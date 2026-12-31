import { BasePublisher } from './base-publisher';
import type { ExtractedContent, MediaItem, PublishResult } from '@/types';

/** Limits of Ownbook's import address (POST /api/import). */
const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 9 * 1024 * 1024;
const MAX_SOURCE_URL = 191;
const MAX_TEXT = 100000;
const IMAGE_TYPE = /^image\/(jpeg|png|gif|webp)/i;

/** Addresses that belong to one post, not to a feed or a profile. */
const POST_ADDRESS = /pfbid|\/(p|reel|reels|posts|permalink|photos|comments|status|video|videos|pin|update)\/[^/?#]|[?&](story_fbid|fbid|v)=/i;

/**
 * Publishes to an Ownbook site with the key made on its dashboard, one post per request.
 * The site refuses a source_url it already has, so nothing is copied twice.
 */
export class OwnbookPublisher extends BasePublisher {
  async publish(content: ExtractedContent): Promise<PublishResult> {
    const publish = !!this.destination.config.publishNow;
    const body: Record<string, unknown> = {
      source_url: this.sourceUrl(content),
      text: this.text(content),
      images: await this.images(content.media || []),
      publish,
    };
    const link = this.originalUrl(content);
    if (link && link.length <= 2048) body.link_url = link; // the site shows the original from it

    let res = await this.request('/api/import', body);
    // Hosts with a small upload limit: try again with fewer pictures
    while (res.status === 413 && (body.images as string[]).length > 0) {
      const images = body.images as string[];
      body.images = images.slice(0, Math.floor(images.length / 2));
      res = await this.request('/api/import', body);
    }

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) return { success: false, error: this.problem(res.status, data) };

    return {
      success: true,
      remoteId: data.post?.id != null ? String(data.post.id) : undefined,
      publishedUrl: data.post?.url,
      metadata: { draft: data.post?.status === 'draft', alreadyThere: !!data.skipped },
    };
  }

  async testConnection(): Promise<boolean> {
    return (await this.checkConnection()).ok;
  }

  /** Like testConnection, with the reason in words for the settings page. */
  async checkConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      const res = await this.request('/api/import/ping');
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) return { ok: true, message: `Connected to ${data.site || 'your site'}.` };
      return { ok: false, message: this.problem(res.status, data) };
    } catch {
      return { ok: false, message: 'Could not reach the site. Check the address.' };
    }
  }

  private request(path: string, body?: unknown): Promise<Response> {
    return fetch(this.baseUrl() + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${(this.destination.config.token || '').trim()}`,
      },
      credentials: 'omit',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  private problem(status: number, data: { error?: string; message?: string } | null): string {
    if (status === 401) return 'Ownbook refused the key. Make a new key on its dashboard and paste it here.';
    if (data?.error || data?.message) return `Ownbook: ${data.error || data.message}`;
    if (status >= 200 && status < 300) return 'This address did not answer like an Ownbook site. Check it.';
    return `Ownbook answered ${status}. Check the site address.`;
  }

  /** The post's own address. X posts always as x.com, as Ownbook Post Copier sends them. */
  private originalUrl(content: ExtractedContent): string {
    const url = content.url || '';
    if (!/^https?:\/\//i.test(url)) return '';
    const tweet = url.match(/^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com\/([^/]+\/status\/\d+)/i);
    if (tweet) return `https://x.com/${tweet[1]}`;
    // The rest of a post's address is tracking, except on Facebook, where it can be the post's number
    if (content.platform !== 'facebook' && content.platform !== 'custom' && POST_ADDRESS.test(url)) {
      return url.split('#')[0].split('?')[0];
    }
    return url;
  }

  /**
   * What the site uses to recognise a post it already has. When only a page's address is
   * known (a feed, or something saved from the right-click menu), the item's ID is added,
   * or every later save from that page would be taken for the first one.
   */
  private sourceUrl(content: ExtractedContent): string {
    const url = this.originalUrl(content);
    const isPost = content.platform !== 'custom' && POST_ADDRESS.test(url);
    if (isPost && url.length <= MAX_SOURCE_URL) return url;

    const id = encodeURIComponent(isPost ? this.hash(url) : content.id).slice(0, 80);
    const page = (url || `${this.baseUrl()}/`).split('#')[0].split('?')[0];
    const base = page.length + id.length < MAX_SOURCE_URL ? page : new URL(page).origin + '/';
    return `${base}#${id}`;
  }

  private hash(text: string): string {
    let a = 5381;
    let b = 52711;
    for (let i = 0; i < text.length; i++) {
      a = (a * 33) ^ text.charCodeAt(i);
      b = (b * 31) ^ text.charCodeAt(i);
    }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }

  /** Names the author and quotes the text, so it doesn't read as the site owner's own words. */
  private text(content: ExtractedContent): string {
    const text = (content.content?.text || '').trim().slice(0, MAX_TEXT - 5000);
    if (content.platform === 'custom') return text;

    const name = content.author?.name;
    const known = name && name !== 'Unknown' && name !== 'Anonymous';
    const intro = known ? `Shared a post by ${name}` : 'Shared a post';
    if (!text) return `${intro}.`;
    const quote = text.split('\n').map((line) => `> ${line}`).join('\n');
    return `${intro}:\n\n${quote}`.slice(0, MAX_TEXT);
  }

  /** Pictures as base64. Videos can't be copied, so their still picture is sent. */
  private async images(media: MediaItem[]): Promise<string[]> {
    const images: string[] = [];
    for (const item of media) {
      if (images.length >= MAX_IMAGES) break;
      const still = item.type === 'video' || item.type === 'audio';
      const url = still ? item.thumbnailUrl : item.url;
      const image = (!still && this.fromDataUrl(item.cachedUrl)) || (url && (await this.fetchImage(url)));
      if (image) images.push(image);
    }
    return images;
  }

  private fromDataUrl(url?: string): string | null {
    const match = url?.match(/^data:([^;,]+);base64,(.+)$/s);
    if (!match || !IMAGE_TYPE.test(match[1]) || match[2].length * 0.75 > MAX_IMAGE_BYTES) return null;
    return match[2];
  }

  private async fetchImage(url: string): Promise<string | null> {
    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok || !IMAGE_TYPE.test(res.headers.get('content-type') || '')) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null;
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(binary);
    } catch {
      return null;
    }
  }
}
