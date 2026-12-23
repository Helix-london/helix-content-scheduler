import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  RawBodyRequest,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { RealIP } from 'nestjs-real-ip';
import { UserAgent } from '@gitroom/nestjs-libraries/user/user.agent';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { Request, Response } from 'express';
import { AgentGraphInsertService } from '@gitroom/nestjs-libraries/agent/agent.graph.insert.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { Readable, pipeline } from 'stream';
import { promisify } from 'util';
import { OnlyURL } from '@gitroom/nestjs-libraries/dtos/webhooks/webhooks.dto';
import { publicResource } from '@gitroom/nestjs-libraries/dtos/webhooks/public.request';
import { CreatePublicCommentDto } from '@gitroom/nestjs-libraries/dtos/comments/add.comment.dto';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';

const pump = promisify(pipeline);

@ApiTags('Public')
@Controller('/public')
export class PublicController {
  constructor(
    private _trackService: TrackService,
    private _agentGraphInsertService: AgentGraphInsertService,
    private _postsService: PostsService,
    private _subscriptionService: SubscriptionService,
    private _automationService: AutomationService
  ) {}
  @Post('/agent')
  async createAgent(@Body() body: { text: string; apiKey: string }) {
    if (
      !body.apiKey ||
      !process.env.AGENT_API_KEY ||
      body.apiKey !== process.env.AGENT_API_KEY
    ) {
      return;
    }
    return this._agentGraphInsertService.newPost(body.text);
  }

  // The platform checks the callback when its webhooks are subscribed
  @Get('/automations/:platform')
  async verifyAutomationWebhook(
    @Param('platform') platform: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response
  ) {
    const verification = await this._automationService.verifyWebhook(
      platform,
      req
    );
    if (typeof verification !== 'string') {
      return res.status(403).send();
    }

    return res.status(200).type('text/plain').send(verification);
  }

  // Comments and messages of the channels, signed by the platform
  @Post('/automations/:platform')
  async automationWebhook(
    @Param('platform') platform: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response
  ) {
    if (!this._automationService.receivesWebhooks(platform)) {
      return res.status(404).send();
    }

    if ((await this._automationService.verifyWebhook(platform, req)) !== true) {
      // a wrong app secret would drop every event without a trace
      this._automationService.logRejectedWebhook().catch(() => {});
      return res.status(403).send();
    }

    // parsed only once the signature is valid
    let payload: any;
    try {
      payload = JSON.parse(req.rawBody!.toString('utf8'));
    } catch (err) {
      return res.status(400).send();
    }

    try {
      return res
        .status(200)
        .json(await this._automationService.processWebhook(platform, payload));
    } catch (err) {
      // the platform delivers the events again
      console.error('[automations] could not queue a webhook');
      return res.status(500).send();
    }
  }

  @Get(`/posts/:id`)
  async getPreview(@Param('id') id: string) {
    // the batch only links the posts in the dashboard, it stays out of the
    // public preview
    return (await this._postsService.getPostsRecursively(id, true)).map(
      ({ childrenPost, batchId, automationId, ...p }) => ({
        ...p,
        ...(p.integration
          ? {
              integration: {
                id: p.integration.id,
                name: p.integration.name,
                picture: p.integration.picture,
                providerIdentifier: p.integration.providerIdentifier,
                profile: p.integration.profile,
              },
            }
          : {}),
      })
    );
  }

  @Get(`/posts/:id/comments`)
  async getComments(@Param('id') postId: string) {
    return { comments: await this._postsService.getComments(postId) };
  }

  @Post(`/posts/:id/comments`)
  async createComment(
    @Param('id') postId: string,
    @Body() body: CreatePublicCommentDto,
    @RealIP() ip: string
  ) {
    return this._postsService.createPublicComment(postId, body, null, ip);
  }

  @Post('/t')
  async trackEvent(
    @Res() res: Response,
    @Req() req: Request,
    @RealIP() ip: string,
    @UserAgent() userAgent: string,
    @Body()
    body: {
      fbclid?: string;
      twclid?: string;
      tt: TrackEnum;
      additional: Record<string, any>;
    }
  ) {
    const { uniqueId, identifiers } = this._trackService.identify(
      req,
      res,
      body
    );
    this._trackService
      .track({
        eventId: uniqueId,
        event: body?.tt,
        ip,
        userAgent,
        value: body?.additional?.value,
        currency: body?.additional?.currency,
        identifiers,
      })
      .catch((err) => {});

    res.status(200).json({
      track: uniqueId,
    });
  }

  @Post('/modify-subscription')
  async modifySubscription(@Body('params') params: string) {
    try {
      const load = AuthService.verifyJWT(params) as {
        orgId: string;
        billing: 'FREE' | 'STANDARD' | 'TEAM' | 'PRO' | 'ULTIMATE';
      };

      if (
        !load ||
        !load.orgId ||
        typeof load.orgId !== 'string' ||
        !load.billing ||
        !pricing[load.billing] ||
        'timeLimit' in load || // team invite token
        'providerName' in load || // login token (full User row)
        'expires' in load // password reset token
      ) {
        return { success: false };
      }

      const totalChannels = pricing[load.billing].channel || 0;

      await this._subscriptionService.modifySubscriptionByOrg(
        load.orgId,
        totalChannels,
        load.billing
      );

      return { success: true };
    } catch (err) {
      return { success: false };
    }
  }

  @Get('/stream')
  async streamFile(
    @Query() query: OnlyURL,
    @Res() res: Response,
    @Req() req: Request
  ) {
    const { url } = query;
    const ac = new AbortController();
    const onClose = () => ac.abort();
    req.on('aborted', onClose);
    res.on('close', onClose);

    // This public route may only read configured media origins. The shared
    // reader checks each destination and does not forward request credentials.
    let r: globalThis.Response;
    try {
      r = await publicResource(url, { signal: ac.signal, stream: true });
    } catch {
      return res.status(400).send('Invalid or blocked media URL');
    }

    if (!r.ok && r.status !== 206) {
      await r.body?.cancel();
      return res.status(502).send('Media unavailable');
    }

    const type = r.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (type && type !== 'video/mp4' && type !== 'application/octet-stream') {
      await r.body?.cancel();
      return res.status(415).send('Unsupported media');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'video/mp4');

    const contentRange = r.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    const len = r.headers.get('content-length');
    if (len) res.setHeader('Content-Length', len);

    const acceptRanges = r.headers.get('accept-ranges') ?? 'bytes';
    res.setHeader('Accept-Ranges', acceptRanges);

    if (r.status === 206) res.status(206); // Partial Content for range responses

    try {
      await pump(Readable.fromWeb(r.body as any), res);
    } catch (err) {}
  }
}
