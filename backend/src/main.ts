import 'reflect-metadata';
import {
  ArgumentsHost,
  Catch,
  Controller,
  ExceptionFilter,
  Get,
  HttpException,
  Module,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  register,
} from 'prom-client';
import { canScrape, registerApplicationMetrics } from './metrics';
import {
  Access,
  Public,
  db,
  env,
  origin,
  production,
  redis,
  secret,
} from './platform';
import { AuthController } from './auth';
import { CatalogController, ManageCatalogController } from './catalog';
import { ApplicationsController } from './applications';
import { DocumentsController } from './documents';
import { WaitingController } from './waiting';
import { StaffUsersController } from './staff-users';
import { ReviewController } from './review';
import { PaymentsController } from './payments';
import {
  OperationsController,
  ReportsController,
  CommunicationController,
} from './operations';

collectDefaultMetrics();
const collectApplicationMetrics = registerApplicationMetrics();
const duration = new Histogram({
  name: 'examdesk_http_duration_seconds',
  help: 'API request latency',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
});
const requests = new Counter({
  name: 'examdesk_http_requests_total',
  help: 'API requests by result',
  labelNames: ['method', 'route', 'status'],
});
@Public()
@Controller()
class HealthController {
  @Get('health/live') live() {
    return { status: 'ok' };
  }
  @Get('health/ready') async ready() {
    try {
      await Promise.all([db.$queryRaw`SELECT 1`, redis.ping()]);
    } catch {
      throw new ServiceUnavailableException();
    }
    return { status: 'ok' };
  }
  @Get('metrics') async metrics(@Res() res: Response) {
    if (!canScrape(res.req.get('Authorization'))) {
      res.sendStatus(403);
      return;
    }
    await collectApplicationMetrics();
    res.type(register.contentType).send(await register.metrics());
  }
}
@Catch()
class RedactedExceptions implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (response.headersSent) {
      response.end();
      return;
    }
    if (error instanceof HttpException) {
      const body = error.getResponse();
      response
        .status(error.getStatus())
        .json(typeof body === 'string' ? { message: body } : body);
      return;
    }
    const code = (error as { code?: string } | null)?.code;
    const status =
      code === 'P2025'
        ? 404
        : code === 'P2002'
          ? 409
          : code === 'P2003'
            ? 400
            : code === 'P2024' || code === 'P2034'
              ? 503
              : 500;
    if (status >= 500)
      process.stderr.write(`API request failed with status ${status}\n`);
    response.status(status).json({
      message:
        status === 404
          ? 'Record unavailable'
          : status === 409
            ? 'Record already exists'
            : status === 400
              ? 'Referenced record is invalid'
              : status === 503
                ? 'Service busy. Retry shortly.'
                : 'The service could not complete this request.',
    });
  }
}
@Module({
  controllers: [
    HealthController,
    AuthController,
    CatalogController,
    ManageCatalogController,
    ApplicationsController,
    DocumentsController,
    WaitingController,
    ReviewController,
    PaymentsController,
    OperationsController,
    ReportsController,
    CommunicationController,
    StaffUsersController,
  ],
  providers: [{ provide: APP_GUARD, useClass: Access }],
})
class ApplicationModule {}

export async function createApp() {
  if (production) {
    env('REDIS_URL');
    env('TURNSTILE_SECRET');
    [
      'ACCESS_SECRET',
      'REFRESH_SECRET',
      'MFA_SECRET',
      'PAYMENT_WEBHOOK_SECRET',
      'PERMIT_SECRET',
      'QUEUE_SECRET',
    ].forEach(secret);
    if (
      new URL(origin()).protocol !== 'https:' ||
      process.env.MOCK_PAYMENTS === 'true'
    )
      throw new Error(
        'Production requires HTTPS and real payment configuration',
      );
  }
  const app = await NestFactory.create(ApplicationModule, {
    rawBody: true,
    logger: ['error', 'warn'],
  });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new RedactedExceptions());
  const instance = app.getHttpAdapter().getInstance();
  instance.disable('x-powered-by');
  if (process.env.TRUST_PROXY_HOPS)
    instance.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
  const docs = !production || process.env.ENABLE_SWAGGER === 'true';
  app.use(
    helmet({
      contentSecurityPolicy: docs
        ? {
            directives: {
              scriptSrc: ["'self'", "'unsafe-inline'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
            },
          }
        : undefined,
      strictTransportSecurity: production ? undefined : false,
    }),
  );
  app.use(cookieParser());
  app.use((req: Request, res: Response, next: NextFunction) => {
    const stop = duration.startTimer();
    res.once('finish', () => {
      const labels = {
        method: req.method,
        route:
          typeof req.route?.path === 'string' ? req.route.path : 'unmatched',
        status: String(res.statusCode),
      };
      stop(labels);
      requests.inc(labels);
    });
    res.set('Cache-Control', 'no-store');
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      req.path !== '/api/payments/webhook' &&
      req.get('Origin') !== origin()
    ) {
      res.status(403).json({ message: 'Request origin is not allowed' });
      return;
    }
    next();
  });
  if (docs)
    SwaggerModule.setup(
      'api/docs',
      app,
      SwaggerModule.createDocument(
        app,
        new DocumentBuilder()
          .setTitle('ExamDesk API')
          .setDescription(
            'REST API for the independent civil service examination platform',
          )
          .setVersion('1.0')
          .addCookieAuth('access')
          .build(),
      ),
    );
  return app;
}
if (require.main === module) {
  createApp()
    .then(async (app) => {
      app.enableShutdownHooks();
      await app.listen(Number(env('PORT', '3000')), '0.0.0.0');
    })
    .catch(() => {
      process.stderr.write('API startup failed\n');
      process.exitCode = 1;
    });
}
