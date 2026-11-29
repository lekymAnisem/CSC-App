import {
  Controller,
  ForbiddenException,
  HttpException,
  Post,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import {
  Actor,
  Current,
  QueueAccess,
  env,
  rate,
  redis,
  secret,
} from './platform';

const queue = '{admission}:queue',
  expiry = '{admission}:expiry',
  active = '{admission}:active',
  sequence = '{admission}:seq',
  throttle = '{admission}:rate';
const enabled = () => process.env.WAITING_ROOM === 'true';
const script = `
local user=ARGV[1]
local clock=redis.call('TIME')
local now=tonumber(clock[1])*1000+math.floor(tonumber(clock[2])/1000)
local cap=tonumber(ARGV[2])
local expired=redis.call('ZRANGEBYSCORE',KEYS[2],'-inf',now,'LIMIT',0,500)
for _,id in ipairs(expired) do redis.call('ZREM',KEYS[1],id); redis.call('ZREM',KEYS[2],id) end
local untilTime=tonumber(redis.call('ZSCORE',KEYS[3],user) or 0)
if untilTime>now then return {0,untilTime} end
redis.call('ZREMRANGEBYSCORE',KEYS[3],'-inf',now)
redis.call('ZADD',KEYS[2],now+900000,user)
if not redis.call('ZSCORE',KEYS[1],user) then redis.call('ZADD',KEYS[1],redis.call('INCR',KEYS[4]),user) end
local bucket=math.floor(now/1000)
local used=tonumber(redis.call('HGET',KEYS[5],bucket) or 0)
local available=cap-used
if available>0 then
  local ids=redis.call('ZRANGE',KEYS[1],0,available-1)
  for _,id in ipairs(ids) do
    redis.call('ZREM',KEYS[1],id)
    local ttl=tonumber(redis.call('ZSCORE',KEYS[2],id) or 0)
    redis.call('ZREM',KEYS[2],id)
    if ttl>now then
      redis.call('ZADD',KEYS[3],now+120000,id)
      redis.call('HINCRBY',KEYS[5],bucket,1)
    end
  end
  redis.call('HDEL',KEYS[5],bucket-1,bucket-2)
  redis.call('EXPIRE',KEYS[5],3)
end
untilTime=tonumber(redis.call('ZSCORE',KEYS[3],user) or 0)
if untilTime>now then return {0,untilTime} end
return {redis.call('ZRANK',KEYS[1],user)+1,0}
`;
export async function admission(
  actor: Actor,
  applicationId: string,
  token?: string,
) {
  if (!enabled()) return;
  try {
    const claims = jwt.verify(token || '', secret('QUEUE_SECRET'), {
      algorithms: ['HS256'],
      audience: 'submission',
      issuer: 'examdesk',
    });
    if (
      typeof claims === 'string' ||
      claims.sub !== actor.id ||
      claims.sid !== actor.sid ||
      Number(await redis.zscore(active, actor.id)) <= Date.now()
    )
      throw new Error();
    const key = `admission-target:${actor.id}:${claims.exp}`;
    if (
      !(await redis.set(key, applicationId, 'EX', 125, 'NX')) &&
      (await redis.get(key)) !== applicationId
    )
      throw new Error();
  } catch {
    throw new HttpException(
      'Enter the waiting room to submit your application',
      429,
    );
  }
}
@Controller('waiting-room')
export class WaitingController {
  @Post()
  @QueueAccess()
  async enter(@Current() actor: Actor) {
    if (actor.roleId !== 'APPLICANT') throw new ForbiddenException();
    if (!enabled()) return { position: 0, waitSeconds: 0 };
    await rate(`queue:${actor.id}`, 30, 60);
    const cap = Number(env('ADMISSIONS_PER_SECOND', '5'));
    if (!Number.isInteger(cap) || cap < 1 || cap > 1000)
      throw new Error('Invalid admissions rate');
    const [position, expires] = (await redis.eval(
      script,
      5,
      queue,
      expiry,
      active,
      sequence,
      throttle,
      actor.id,
      cap,
    )) as [number, number];
    const token = expires
      ? jwt.sign(
          { sid: actor.sid, exp: Math.floor(expires / 1000) },
          secret('QUEUE_SECRET'),
          {
            algorithm: 'HS256',
            subject: actor.id,
            issuer: 'examdesk',
            audience: 'submission',
          },
        )
      : undefined;
    return { position, waitSeconds: Math.ceil(position / cap), token };
  }
}
