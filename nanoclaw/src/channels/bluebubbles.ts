import http from 'http';

import {
  ASSISTANT_HAS_OWN_NUMBER,
  ASSISTANT_NAME,
} from '../config.js';
import { updateChatName } from '../db.js';
import { logger } from '../logger.js';
import {
  Channel,
  OnInboundMessage,
  OnChatMetadata,
  RegisteredGroup,
} from '../types.js';
import { registerChannel, ChannelOpts } from './registry.js';
import { readEnvFile } from '../env.js';

/** Read BlueBubbles config, checking process.env first then .env file. */
function getBBConfig() {
  const env = readEnvFile([
    'BLUEBUBBLES_SERVER_URL',
    'BLUEBUBBLES_PASSWORD',
    'BLUEBUBBLES_WEBHOOK_PORT',
  ]);
  return {
    serverUrl:
      process.env.BLUEBUBBLES_SERVER_URL || env.BLUEBUBBLES_SERVER_URL || '',
    password:
      process.env.BLUEBUBBLES_PASSWORD || env.BLUEBUBBLES_PASSWORD || '',
    webhookPort: parseInt(
      process.env.BLUEBUBBLES_WEBHOOK_PORT ||
        env.BLUEBUBBLES_WEBHOOK_PORT ||
        '3200',
      10,
    ),
  };
}

interface BlueBubblesMessage {
  guid: string;
  text: string;
  dateCreated: number;
  isFromMe: boolean;
  handle?: {
    address: string;
    firstName?: string;
    lastName?: string;
  };
  chats?: Array<{
    guid: string;
    displayName?: string;
    chatIdentifier?: string;
  }>;
}

interface BlueBubblesWebhookPayload {
  type: string;
  data: BlueBubblesMessage;
}

export class BlueBubblesChannel implements Channel {
  name = 'bluebubbles';

  private connected = false;
  private webhookServer: http.Server | null = null;
  private opts: ChannelOpts;
  private serverUrl = '';
  private password = '';
  private webhookPort = 3200;

  constructor(opts: ChannelOpts) {
    this.opts = opts;
  }

  async connect(): Promise<void> {
    const cfg = getBBConfig();
    this.serverUrl = cfg.serverUrl;
    this.password = cfg.password;
    this.webhookPort = cfg.webhookPort;

    if (!this.serverUrl || !this.password) {
      logger.warn(
        'BlueBubbles not configured (missing BLUEBUBBLES_SERVER_URL or BLUEBUBBLES_PASSWORD)',
      );
      return;
    }

    // Verify server is reachable
    try {
      const resp = await this.apiGet('/api/v1/ping');
      if (resp.status !== 200) {
        throw new Error(`Ping failed with status ${resp.status}`);
      }
      logger.info('BlueBubbles server is reachable');
    } catch (err) {
      logger.error({ err }, 'Failed to connect to BlueBubbles server');
      throw err;
    }

    // Start webhook listener
    await this.startWebhookServer();
    this.connected = true;

    // Sync chat metadata
    await this.syncGroups(true).catch((err) =>
      logger.error({ err }, 'Initial BlueBubbles chat sync failed'),
    );

    logger.info('BlueBubbles channel connected');
  }

  async sendMessage(jid: string, text: string): Promise<void> {
    const prefixed = ASSISTANT_HAS_OWN_NUMBER
      ? text
      : `${ASSISTANT_NAME}: ${text}`;

    try {
      await this.apiPost('/api/v1/message/text', {
        chatGuid: jid,
        message: prefixed,
      });
      logger.info({ jid, length: prefixed.length }, 'BlueBubbles message sent');
    } catch (err) {
      logger.error({ jid, err }, 'Failed to send BlueBubbles message');
      throw err;
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  ownsJid(jid: string): boolean {
    // BlueBubbles chat GUIDs start with "iMessage;" or "SMS;"
    return jid.startsWith('iMessage;') || jid.startsWith('SMS;');
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    if (this.webhookServer) {
      this.webhookServer.close();
      this.webhookServer = null;
    }
  }

  async setTyping(jid: string, isTyping: boolean): Promise<void> {
    if (!isTyping) return; // BlueBubbles only supports start-typing
    try {
      await this.apiPost(`/api/v1/chat/${encodeURIComponent(jid)}/typing`, {});
      logger.debug({ jid }, 'Typing indicator sent');
    } catch (err) {
      logger.debug({ jid, err }, 'Failed to send typing indicator');
    }
  }

  async syncGroups(force: boolean): Promise<void> {
    try {
      logger.info('Syncing chat metadata from BlueBubbles...');
      const resp = await this.apiPost('/api/v1/chat/query', {
        withLastMessage: false,
        limit: 1000,
        offset: 0,
      });

      if (!resp.data) return;

      let count = 0;
      for (const chat of resp.data) {
        const guid = chat.guid as string;
        const name =
          (chat.displayName as string) ||
          (chat.chatIdentifier as string) ||
          guid;
        const isGroup = guid.includes(';+;');

        updateChatName(guid, name);
        this.opts.onChatMetadata(
          guid,
          new Date().toISOString(),
          name,
          'bluebubbles',
          isGroup,
        );
        count++;
      }

      logger.info({ count }, 'BlueBubbles chat metadata synced');
    } catch (err) {
      logger.error({ err }, 'Failed to sync BlueBubbles chat metadata');
    }
  }

  // --- HTTP helpers ---

  private async apiGet(
    endpoint: string,
  ): Promise<{ status: number; data?: any }> {
    const url = `${this.serverUrl}${endpoint}?password=${encodeURIComponent(this.password)}`;
    const resp = await fetch(url);
    const body = (await resp.json()) as { data?: unknown };
    return { status: resp.status, data: body.data };
  }

  private async apiPost(
    endpoint: string,
    payload: Record<string, unknown>,
  ): Promise<{ status: number; data?: any }> {
    const url = `${this.serverUrl}${endpoint}?password=${encodeURIComponent(this.password)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = (await resp.json()) as { data?: unknown };
    return { status: resp.status, data: body.data };
  }

  // --- Webhook server ---

  private startWebhookServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.webhookServer = http.createServer((req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405);
          res.end();
          return;
        }

        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });

        req.on('end', () => {
          try {
            const payload: BlueBubblesWebhookPayload = JSON.parse(body);
            this.handleWebhook(payload);
          } catch (err) {
            logger.error({ err }, 'Failed to parse BlueBubbles webhook');
          }
          res.writeHead(200);
          res.end('OK');
        });
      });

      this.webhookServer.on('error', (err) => {
        logger.error({ err, port: this.webhookPort }, 'Webhook server error');
        reject(err);
      });

      this.webhookServer.listen(this.webhookPort, () => {
        logger.info(
          { port: this.webhookPort },
          'BlueBubbles webhook server listening',
        );
        resolve();
      });
    });
  }

  private handleWebhook(payload: BlueBubblesWebhookPayload): void {
    if (payload.type !== 'new-message') {
      logger.debug({ type: payload.type }, 'Ignoring BlueBubbles webhook event');
      return;
    }

    const msg = payload.data;
    if (!msg || !msg.text) return;

    const chatGuid = msg.chats?.[0]?.guid;
    if (!chatGuid) {
      logger.warn({ msgGuid: msg.guid }, 'Message has no chat GUID, skipping');
      return;
    }

    const isGroup = chatGuid.includes(';+;');
    const timestamp = new Date(msg.dateCreated).toISOString();

    // Build sender info
    const senderAddress = msg.handle?.address || '';
    const senderName =
      [msg.handle?.firstName, msg.handle?.lastName]
        .filter(Boolean)
        .join(' ') || senderAddress;

    // Notify about chat metadata
    const chatName = msg.chats?.[0]?.displayName || chatGuid;
    this.opts.onChatMetadata(
      chatGuid,
      timestamp,
      chatName,
      'bluebubbles',
      isGroup,
    );

    // Only deliver to registered groups
    const groups = this.opts.registeredGroups();
    if (!groups[chatGuid]) return;

    const fromMe = msg.isFromMe || false;
    const isBotMessage = ASSISTANT_HAS_OWN_NUMBER
      ? fromMe
      : msg.text.startsWith(`${ASSISTANT_NAME}:`);

    this.opts.onMessage(chatGuid, {
      id: msg.guid,
      chat_jid: chatGuid,
      sender: senderAddress,
      sender_name: senderName,
      content: msg.text,
      timestamp,
      is_from_me: fromMe,
      is_bot_message: isBotMessage,
    });
  }
}

// Always register — connect() checks config at runtime
registerChannel(
  'bluebubbles',
  (opts: ChannelOpts) => new BlueBubblesChannel(opts),
);
