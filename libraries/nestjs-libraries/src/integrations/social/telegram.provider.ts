import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import dayjs from 'dayjs';
import {
  BadBody,
  SocialAbstract,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
//@ts-ignore
import mime from 'mime';
import TelegramBot from 'node-telegram-bot-api';
import { Integration } from '@prisma/client';
import striptags from 'striptags';

const telegramBot = new TelegramBot(process.env.TELEGRAM_TOKEN!);
// Added to support local storage posting
const frontendURL = process.env.FRONTEND_URL || 'http://localhost:5000';
const mediaStorage = process.env.STORAGE_PROVIDER || 'local';

export class TelegramProvider extends SocialAbstract implements SocialProvider {
  override maxConcurrentJob = 3; // Telegram has moderate bot API limits
  identifier = 'telegram';
  name = 'Telegram';
  isBetweenSteps = false;
  isWeb3 = true;
  scopes = [] as string[];
  editor = 'html' as const;
  maxLength() {
    return 4096;
  }

  async refreshToken(refresh_token: string): Promise<AuthTokenDetails> {
    return {
      refreshToken: '',
      expiresIn: 0,
      accessToken: '',
      id: '',
      name: '',
      picture: '',
      username: '',
    };
  }

  async generateAuthUrl() {
    const state = makeSecureId(17);
    const word = makeSecureId(10);
    try {
      if (
        (await ioRedis.set(`telegramLogin:${state}`, word, 'EX', 3600, 'NX')) !== 'OK' ||
        (await ioRedis.set(`telegramPending:${word}`, state, 'EX', 3600, 'NX')) !== 'OK'
      ) {
        throw new Error('Pairing unavailable');
      }
    } catch {
      throw new Error('Telegram pairing unavailable');
    }
    return {
      url: `${word}||${state}`,
      codeVerifier: word,
      state,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh?: string;
  }) {
    const pairKey = `telegramPair:${params.codeVerifier}`;
    let chat;
    try {
      const pairedChatId = await ioRedis.getdel(pairKey);
      if (!pairedChatId || pairedChatId !== params.code) {
        return 'No chat found';
      }
      chat = await telegramBot.getChat(pairedChatId);
    } catch {
      throw new Error('Telegram profile lookup failed');
    }

    if (!chat?.id) {
      return 'No chat found';
    }

    // Modified id to work with chat.username (public groups/channels) or chat.id (private groups/channels) when chat.username is not available
    return {
      id: String(chat.username ? chat.username : chat.id),
      name: chat.title!,
      accessToken: String(chat.id),
      refreshToken: '',
      expiresIn: dayjs().add(200, 'year').unix() - dayjs().unix(),
      // Telegram file URLs include the bot credential. Keep them server-side.
      picture: '',
      username: chat.username!,
    };
  }

  async getBotId(query: { id?: number; word: string }) {
    try {
      return await this.pollUpdates(query);
    } catch {
      throw new Error('Telegram pairing failed');
    }
  }

  private async pollUpdates(query: { id?: number; word: string }) {
    if (typeof query.word !== 'string' || !/^[a-zA-Z0-9]{10}$/.test(query.word)) {
      return {};
    }
    const pending = `telegramPending:${query.word}`;
    const state = await ioRedis.get(pending);
    if (!state || !/^[a-zA-Z0-9]{17}$/.test(state)) return {};
    const isCurrent = async () =>
      (await ioRedis.get(`telegramLogin:${state}`)) === query.word &&
      (await ioRedis.get(`login:${state}`)) === query.word &&
      !!(await ioRedis.get(`organization:${state}`));
    if (!(await isCurrent())) return {};

    // Added allowed_updates Ensure only necessary updates are fetched
    const res = await telegramBot.getUpdates({
      ...(query.id ? { offset: query.id } : {}),
      allowed_updates: ['message', 'channel_post'],
    });
    //message.text is for groups, channel_post.text is for channels
    const match = res.find(
      (p) =>
        (p?.message?.text === `/connect ${query.word}` &&
          p?.message?.chat?.id) ||
        (p?.channel_post?.text === `/connect ${query.word}` &&
          p?.channel_post?.chat?.id)
    );
    // get correct chatId based on the channel type
    const chatId = match?.message?.chat?.id || match?.channel_post?.chat?.id;

    // prevents the code from running while chatId is still undefined to avoid the error 'ETELEGRAM: 400 Bad Request: chat_id is empty'. the code would still work eventually but console spam is not pretty
    if (chatId) {
      if (!(await isCurrent()) || (await ioRedis.getdel(pending)) !== state) {
        return {};
      }
      //get the numberic ID of the bot
      const botId = (await telegramBot.getMe()).id;
      // check if the bot is an admin in the chat
      const isAdmin = await this.botIsAdmin(chatId, botId);
      // get the messageId of the message that triggered the connection
      const connectMessageId =
        match?.message?.message_id || match?.channel_post?.message_id;

      if (!isAdmin) {
        // alternatively you can replace this with a console.log if you do not want to inform the user of the bot's admin status
        await telegramBot.sendMessage(
          chatId,
          "Pairing request received. I don't have admin privileges to delete these messages, please go ahead and remove them yourself."
        );
      } else {
        // Delete the message that triggered the connection
        if (connectMessageId !== undefined) {
          await telegramBot.deleteMessage(chatId, connectMessageId);
        }
        // Send success message to the chat
        const successMessage = await telegramBot.sendMessage(
          chatId,
          'Pairing request received. Message will be deleted in 10 seconds.'
        );
        // Delete the success message after 10 seconds
        setTimeout(async () => {
          try {
            await telegramBot.deleteMessage(chatId, successMessage.message_id);
          } catch {
            console.warn('Telegram confirmation cleanup failed');
          }
        }, 10000);
      }
      if (!(await isCurrent())) return {};
      const stored = await ioRedis.set(
        `telegramPair:${query.word}`,
        String(chatId),
        'EX',
        3600,
        'NX'
      );
      if (stored !== 'OK') {
        throw new Error('Pairing already exists');
      }
    }

    // modified lastChatId to work with any type of channel (private/public groups/channels)
    return chatId
      ? { chatId }
      : res.length > 0
      ? {
          lastChatId: res[res.length - 1].update_id + 1,
        }
      : {};
  }

  private processMedia(mediaFiles: PostDetails['media']) {
    return (mediaFiles || []).map((media) => {
      let mediaUrl = media.path;
      if (mediaStorage === 'local' && mediaUrl.startsWith(frontendURL)) {
        mediaUrl = mediaUrl.replace(frontendURL, '');
      }
      // node-telegram-bot-api uploads any existing local path it is given, so
      // everything that isn't a url has to be a file of the upload directory
      if (mediaUrl.indexOf('http') !== 0) {
        mediaUrl = this.localMediaPath(mediaUrl, 'telegram-error');
      }
      //get mime type to pass contentType to telegram api.
      //some photos and videos might not pass telegram api restrictions, so they are sent as documents instead of returning errors
      const mimeType = mime.getType(mediaUrl); // Detect MIME type
      let mediaType: 'photo' | 'video' | 'document';

      if (mimeType?.startsWith('image/')) {
        mediaType = 'photo';
      } else if (mimeType?.startsWith('video/')) {
        mediaType = 'video';
      } else {
        mediaType = 'document';
      }

      return {
        type: mediaType,
        media: mediaUrl,
        fileOptions: {
          filename: media.path.split('/').pop(),
          contentType: mimeType || 'application/octet-stream',
        },
      };
    });
  }

  private async sendMessage(
    accessToken: string,
    message: PostDetails,
    replyToMessageId?: number
  ): Promise<number | null> {
    try {
      return await this.sendMessageInternal(
        accessToken,
        message,
        replyToMessageId
      );
    } catch (error: any) {
      // A Telegram 400 is a permanent rejection of this request (caption too
      // long, media Telegram could not download, ...): retrying it can never
      // succeed, so surface it to the user instead.
      const body = error?.response?.body;
      if (error?.code === 'ETELEGRAM' && body?.error_code === 400) {
        throw new BadBody(
          'telegram-error',
          '{"error_code":400}',
          '{}',
          body.description === 'Bad Request: failed to get HTTP URL content'
            ? 'Telegram could not download your media file, please check the file and try again'
            : 'Telegram rejected the post. Check the message and media.'
        );
      }
      const status = error?.code === 'ETELEGRAM' ? body?.error_code : undefined;
      if (status === 401 || status === 403) {
        throw new BadBody(
          'telegram-error', JSON.stringify({ error_code: status }), '{}',
          'Telegram denied access. Check the bot connection and permissions.'
        );
      }
      if (status === 429) {
        const seconds = body?.parameters?.retry_after;
        const delay = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
        // Existing workflows retry generic errors without respecting retry_after.
        throw Object.assign(new BadBody(
          'telegram-error', JSON.stringify({ error_code: 429, retry_after: delay }), '{}',
          delay ? 'Telegram rate limit reached. Wait at least ' + delay + ' seconds before retrying.'
            : 'Telegram rate limit reached. Please retry later.'
        ), { status: 429, retry_after: delay });
      }
      if (error instanceof BadBody && (error as any).partialTelegramDelivery === true) {
        throw new BadBody(
          'telegram-error', '{}', '{}',
          'Telegram delivery may be partial. Check the channel before resending.'
        );
      }
      if (error instanceof BadBody) {
        throw new BadBody('telegram-error', '{}', '{}', 'Invalid Telegram post');
      }
      if (Number.isInteger(status) && status >= 500 && status < 600) {
        throw new Error('Telegram posting failed');
      }
      throw new BadBody(
        'telegram-error', '{}', '{}',
        'Telegram delivery is unconfirmed. Check the channel before resending.'
      );
    }
  }

  private async sendMessageInternal(
    accessToken: string,
    message: PostDetails,
    replyToMessageId?: number
  ): Promise<number | null> {
    let messageId: number | null = null;
    const mediaFiles = message.media || [];
    const text = striptags(message.message || '', ['u', 'strong', 'p', 'br'])
      .replace(/<strong>/g, '<b>')
      .replace(/<\/strong>/g, '</b>')
      .replace(/<p>(.*?)<\/p>/g, '$1\n')
      .replace(/<br[^>]*>/gi, '\n');

    const processedMedia = this.processMedia(mediaFiles);

    // if there's no media, bot sends a text message only
    if (processedMedia.length === 0) {
      const response = await telegramBot.sendMessage(accessToken, text, {
        parse_mode: 'HTML',
        ...(replyToMessageId ? { reply_parameters: { message_id: replyToMessageId } } : {}),
      });
      messageId = response.message_id;
    }
    // if there's only one media, bot sends the media with the text message as caption
    else if (processedMedia.length === 1) {
      const media = processedMedia[0];
      const options = {
        caption: text,
        parse_mode: 'HTML' as const,
        ...(replyToMessageId ? { reply_parameters: { message_id: replyToMessageId } } : {}),
      };
      const response =
        media.type === 'video'
          ? await telegramBot.sendVideo(
              accessToken,
              media.media,
              options,
              media.fileOptions
            )
          : media.type === 'photo'
          ? await telegramBot.sendPhoto(
              accessToken,
              media.media,
              options,
              media.fileOptions
            )
          : await telegramBot.sendDocument(
              accessToken,
              media.media,
              options,
              media.fileOptions
            );
      messageId = response.message_id;
    }
    // if there are multiple media, bot sends them as a media group - max 10 media per group - with the text as a caption (if there are more than 1 group, the caption will only be sent with the first group)
    else {
      const mediaGroups = this.chunkMedia(processedMedia, 10);
      for (let i = 0; i < mediaGroups.length; i++) {
        const mediaGroup = mediaGroups[i].map((m, index) => ({
          type: m.type === 'document' ? 'document' : m.type, // Documents are not allowed in media groups
          media: m.media,
          caption: i === 0 && index === 0 ? text : undefined,
          parse_mode: 'HTML',
        }));

        try {
          const response = await telegramBot.sendMediaGroup(
            accessToken,
            mediaGroup as any[],
            {
              ...(replyToMessageId && i === 0
                ? { reply_parameters: { message_id: replyToMessageId } }
                : {}),
            }
          );
          if (!response?.[0]?.message_id) {
            throw Object.assign(new BadBody('telegram-error', '{}', '{}'), {
              partialTelegramDelivery: true,
            });
          }
          if (i === 0) {
            messageId = response[0].message_id;
          }
        } catch (failure) {
          if (i === 0) throw failure;
          // Do not replay delivered groups when a later group fails.
          throw Object.assign(new BadBody('telegram-error', '{}', '{}'), {
            partialTelegramDelivery: true,
          });
        }
      }
    }

    return messageId;
  }

  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails[]
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;

    const messageId = await this.sendMessage(accessToken, firstPost);

    // for private groups/channels message.id is undefined so the link generated by Postiz will be unusable "https://t.me/c/undefined/16"
    // to avoid that, we use accessToken instead of message.id and we generate the link manually removing the -100 from the start.
    if (messageId) {
      return [
        {
          id: firstPost.id,
          postId: String(messageId),
          releaseURL: `https://t.me/${
            id !== 'undefined' ? id : `c/${accessToken.replace('-100', '')}`
          }/${messageId}`,
          status: 'completed',
        },
      ];
    }

    return [];
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [commentPost] = postDetails;
    const replyToId = Number(lastCommentId || postId);

    const messageId = await this.sendMessage(accessToken, commentPost, replyToId);

    if (messageId) {
      return [
        {
          id: commentPost.id,
          postId: String(messageId),
          releaseURL: `https://t.me/${
            id !== 'undefined' ? id : `c/${accessToken.replace('-100', '')}`
          }/${messageId}`,
          status: 'completed',
        },
      ];
    }

    return [];
  }
  // chunkMedia is used to split media into groups of "size". 10 is used here because telegram api allows a maximum of 10 media per group
  private chunkMedia(media: { type: string; media: string }[], size: number) {
    const result = [];
    for (let i = 0; i < media.length; i += size) {
      result.push(media.slice(i, i + size));
    }
    return result;
  }

  async botIsAdmin(chatId: number, botId: number): Promise<boolean> {
    try {
      const chatMember = await telegramBot.getChatMember(chatId, botId);

      return (
        (chatMember.status === 'administrator' ||
          chatMember.status === 'creator') &&
        'can_delete_messages' in chatMember &&
        chatMember.can_delete_messages === true
      );
    } catch (error) {
      console.error('Telegram privilege check failed');
      return false;
    }
  }
}
