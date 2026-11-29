import { timingSafeEqual } from 'node:crypto';
import { Gauge } from 'prom-client';
import { db, production, redis } from './platform';

export function canScrape(header: string | undefined) {
  const token = process.env.METRICS_TOKEN;
  if (!production && !token) return true;
  if (!token || !header) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from('Bearer ' + token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function registerApplicationMetrics() {
  const dependency = new Gauge({
    name: 'examdesk_dependency_up',
    help: 'Whether the API could collect metrics from its dependency',
    labelNames: ['dependency'],
  });
  const inventory = new Gauge({
    name: 'examdesk_inventory_slots',
    help: 'Capacity, allocation, and availability for open future schedules',
    labelNames: ['state'],
  });
  const databaseConnections = new Gauge({
    name: 'examdesk_database_connections',
    help: 'PostgreSQL connections for the application database',
  });
  const waiting = new Gauge({
    name: 'examdesk_waiting_room_applicants',
    help: 'Applicants with unexpired waiting-room or admission entries',
    labelNames: ['state'],
  });
  const outboxJobs = new Gauge({
    name: 'examdesk_outbox_jobs',
    help: 'Unprocessed durable background jobs by dispatch state',
    labelNames: ['state'],
  });
  const oldest = new Gauge({
    name: 'examdesk_outbox_oldest_seconds',
    help: 'Age of the oldest available unfinished background job',
  });

  return async () => {
    await Promise.all([
      db.$queryRaw<
        {
          capacity: number;
          allocated: number;
          connections: number;
          queued: number;
          sent: number;
          age: number;
        }[]
      >`
        WITH inventory AS (
          SELECT COALESCE(sum(i.capacity),0)::float8 AS capacity, COALESCE(sum(i.allocated),0)::float8 AS allocated
          FROM "Inventory" i JOIN "Schedule" s ON s.id=i."scheduleId" JOIN "Exam" e ON e.id=s."examId"
          WHERE e.published AND NOT e.suspended AND e."opensAt"<=(now() AT TIME ZONE 'UTC')
          AND e."closesAt">(now() AT TIME ZONE 'UTC') AND s.date>(now() AT TIME ZONE 'UTC')
        ), outbox AS (
          SELECT (count(*) FILTER (WHERE "dispatchedAt" IS NULL))::float8 AS queued,
                 (count(*) FILTER (WHERE "dispatchedAt" IS NOT NULL))::float8 AS sent,
                 COALESCE(GREATEST(EXTRACT(EPOCH FROM (now() AT TIME ZONE 'UTC') - min("availableAt")),0),0)::float8 AS age
          FROM "Outbox" WHERE "processedAt" IS NULL AND "availableAt"<=(now() AT TIME ZONE 'UTC')
        )
        SELECT inventory.*,outbox.*,d.numbackends::int AS connections
        FROM inventory CROSS JOIN outbox CROSS JOIN pg_stat_database d WHERE d.datname=current_database()`
        .then(([row]) => {
          dependency.set({ dependency: 'postgres' }, 1);
          inventory.set({ state: 'capacity' }, row.capacity);
          inventory.set({ state: 'allocated' }, row.allocated);
          inventory.set({ state: 'available' }, row.capacity - row.allocated);
          databaseConnections.set(row.connections);
          outboxJobs.set({ state: 'queued' }, row.queued);
          outboxJobs.set({ state: 'dispatched' }, row.sent);
          oldest.set(row.age);
        })
        .catch(() => {
          dependency.set({ dependency: 'postgres' }, 0);
          inventory.reset();
          databaseConnections.reset();
          outboxJobs.reset();
          oldest.reset();
        }),
      Promise.all([
        redis.zcount('{admission}:expiry', '(' + Date.now(), '+inf'),
        redis.zcount('{admission}:active', '(' + Date.now(), '+inf'),
      ])
        .then(([queued, admitted]) => {
          dependency.set({ dependency: 'redis' }, 1);
          waiting.set({ state: 'queued' }, queued);
          waiting.set({ state: 'admitted' }, admitted);
        })
        .catch(() => {
          dependency.set({ dependency: 'redis' }, 0);
          waiting.reset();
        }),
    ]);
  };
}
