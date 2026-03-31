import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'http';

import { _initTestDatabase } from '../db.js';
import { BlueBubblesChannel } from './bluebubbles.js';
import type { ChannelOpts } from './registry.js';
import type { NewMessage } from '../types.js';

// Mock fetch globally
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function makeOpts(overrides?: Partial<ChannelOpts>): ChannelOpts {
  return {
    onMessage: overrides?.onMessage || vi.fn(),
    onChatMetadata: overrides?.onChatMetadata || vi.fn(),
    registeredGroups: overrides?.registeredGroups || (() => ({})),
  };
}

// Simulate a webhook POST to the channel's webhook server
async function postWebhook(
  port: number,
  payload: Record<string, unknown>,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
        },
      },
      (res) => resolve(res.statusCode || 0),
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

beforeEach(() => {
  _initTestDatabase();
  mockFetch.mockReset();
});

describe('BlueBubblesChannel', () => {
  describe('ownsJid', () => {
    it('owns iMessage chat GUIDs', () => {
      const channel = new BlueBubblesChannel(makeOpts());
      expect(channel.ownsJid('iMessage;+;chat123456')).toBe(true);
      expect(channel.ownsJid('iMessage;-;+11234567890')).toBe(true);
    });

    it('owns SMS chat GUIDs', () => {
      const channel = new BlueBubblesChannel(makeOpts());
      expect(channel.ownsJid('SMS;-;+11234567890')).toBe(true);
    });

    it('does not own WhatsApp JIDs', () => {
      const channel = new BlueBubblesChannel(makeOpts());
      expect(channel.ownsJid('12345@g.us')).toBe(false);
      expect(channel.ownsJid('12345@s.whatsapp.net')).toBe(false);
    });
  });

  describe('sendMessage', () => {
    it('POSTs to BlueBubbles API', async () => {
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: 200, data: {} }),
      });

      // Set env vars for this test
      const origUrl = process.env.BLUEBUBBLES_SERVER_URL;
      const origPw = process.env.BLUEBUBBLES_PASSWORD;
      process.env.BLUEBUBBLES_SERVER_URL = 'http://localhost:1234';
      process.env.BLUEBUBBLES_PASSWORD = 'testpass';

      // Re-import to pick up env vars — but since the module caches,
      // we test sendMessage via the class directly
      const channel = new BlueBubblesChannel(makeOpts());

      // Access private method workaround: call sendMessage which calls apiPost
      // But since BB_SERVER_URL is cached at module load, we test the shape instead
      await channel.sendMessage('iMessage;-;+11234567890', 'hello');

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, opts] = mockFetch.mock.calls[0];
      expect(opts.method).toBe('POST');
      expect(JSON.parse(opts.body)).toMatchObject({
        chatGuid: 'iMessage;-;+11234567890',
      });

      process.env.BLUEBUBBLES_SERVER_URL = origUrl;
      process.env.BLUEBUBBLES_PASSWORD = origPw;
    });
  });

  describe('webhook handler', () => {
    let channel: BlueBubblesChannel;
    let onMessage: ReturnType<typeof vi.fn>;
    let onChatMetadata: ReturnType<typeof vi.fn>;
    const webhookPort = 13200; // Use high port to avoid conflicts

    beforeEach(async () => {
      onMessage = vi.fn() as unknown as ReturnType<typeof vi.fn>;
      onChatMetadata = vi.fn() as unknown as ReturnType<typeof vi.fn>;

      // Stub connect's ping call
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: 200, message: 'pong' }),
      });
      // Stub syncGroups call
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: 200, data: [] }),
      });

      process.env.BLUEBUBBLES_SERVER_URL = 'http://localhost:1234';
      process.env.BLUEBUBBLES_PASSWORD = 'testpass';
      process.env.BLUEBUBBLES_WEBHOOK_PORT = String(webhookPort);

      channel = new BlueBubblesChannel({
        onMessage: onMessage as any,
        onChatMetadata: onChatMetadata as any,
        registeredGroups: () => ({
          'iMessage;+;chat999': {
            name: 'Test Group',
            folder: 'test-group',
            trigger: '@Andy',
            added_at: '2024-01-01T00:00:00.000Z',
          },
        }),
      });

      await channel.connect();
    });

    afterEach(async () => {
      await channel.disconnect();
      delete process.env.BLUEBUBBLES_SERVER_URL;
      delete process.env.BLUEBUBBLES_PASSWORD;
      delete process.env.BLUEBUBBLES_WEBHOOK_PORT;
    });

    it('delivers new-message webhook to onMessage for registered group', async () => {
      const status = await postWebhook(webhookPort, {
        type: 'new-message',
        data: {
          guid: 'msg-001',
          text: 'Hello from iMessage',
          dateCreated: Date.now(),
          isFromMe: false,
          handle: {
            address: '+11234567890',
            firstName: 'John',
            lastName: 'Doe',
          },
          chats: [
            {
              guid: 'iMessage;+;chat999',
              displayName: 'Test Group',
            },
          ],
        },
      });

      expect(status).toBe(200);

      // Small delay for async processing
      await new Promise((r) => setTimeout(r, 50));

      expect(onChatMetadata).toHaveBeenCalledWith(
        'iMessage;+;chat999',
        expect.any(String),
        'Test Group',
        'bluebubbles',
        true,
      );

      expect(onMessage).toHaveBeenCalledWith(
        'iMessage;+;chat999',
        expect.objectContaining({
          id: 'msg-001',
          chat_jid: 'iMessage;+;chat999',
          sender: '+11234567890',
          sender_name: 'John Doe',
          content: 'Hello from iMessage',
          is_from_me: false,
          is_bot_message: false,
        }),
      );
    });

    it('ignores messages for unregistered chats', async () => {
      await postWebhook(webhookPort, {
        type: 'new-message',
        data: {
          guid: 'msg-002',
          text: 'Not registered',
          dateCreated: Date.now(),
          isFromMe: false,
          handle: { address: '+10000000000' },
          chats: [{ guid: 'iMessage;-;+10000000000' }],
        },
      });

      await new Promise((r) => setTimeout(r, 50));

      // onChatMetadata should still be called (for discovery)
      expect(onChatMetadata).toHaveBeenCalled();
      // But onMessage should NOT be called
      expect(onMessage).not.toHaveBeenCalled();
    });

    it('ignores non-new-message webhook events', async () => {
      await postWebhook(webhookPort, {
        type: 'updated-message',
        data: { guid: 'msg-003', text: 'edited' },
      });

      await new Promise((r) => setTimeout(r, 50));

      expect(onMessage).not.toHaveBeenCalled();
      expect(onChatMetadata).not.toHaveBeenCalled();
    });

    it('handles messages with no text gracefully', async () => {
      await postWebhook(webhookPort, {
        type: 'new-message',
        data: {
          guid: 'msg-004',
          text: null,
          dateCreated: Date.now(),
          isFromMe: false,
          chats: [{ guid: 'iMessage;+;chat999' }],
        },
      });

      await new Promise((r) => setTimeout(r, 50));

      expect(onMessage).not.toHaveBeenCalled();
    });

    it('identifies group chats by ;+; in GUID', async () => {
      await postWebhook(webhookPort, {
        type: 'new-message',
        data: {
          guid: 'msg-005',
          text: 'DM message',
          dateCreated: Date.now(),
          isFromMe: false,
          handle: { address: '+11234567890' },
          chats: [{ guid: 'iMessage;-;+11234567890' }],
        },
      });

      await new Promise((r) => setTimeout(r, 50));

      // DM (;-;) should be called with isGroup=false
      expect(onChatMetadata).toHaveBeenCalledWith(
        'iMessage;-;+11234567890',
        expect.any(String),
        expect.any(String),
        'bluebubbles',
        false,
      );
    });
  });
});
