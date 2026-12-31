import type {
  PlatformType,
  ExtractedContent,
  MediaItem,
  PostMetadata,
  AuthorInfo,
  ContentFormats,
} from '@/types';
import { generateId } from '@/lib/utils/validators';
import TurndownService from 'turndown';
import DOMPurify from 'dompurify';

const BOOKMARK = 'M7.2 3h9.6A2.2 2.2 0 0 1 19 5.2v14.6a1 1 0 0 1-1.55.83L12 17l-5.45 3.63A1 1 0 0 1 5 19.8V5.2A2.2 2.2 0 0 1 7.2 3z';

const BUTTON_STATES = {
  idle: {
    icon: `<path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="${BOOKMARK}"/>`,
    text: 'Save',
    title: 'Save this post with Social Media Saver',
  },
  loading: {
    icon: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="36 18" stroke-linecap="round"/>',
    text: 'Saving',
    title: 'Saving…',
  },
  success: {
    icon: `<path fill="currentColor" d="${BOOKMARK}"/><path class="social-saver-tick" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M8.8 9.8l2.3 2.3 4.2-4.4"/>`,
    text: 'Saved',
    title: 'Saved. Press to save again',
  },
  error: {
    icon: '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M12 7v6M12 16.6v.1"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>',
    text: 'Try again',
    title: 'Could not save. Press to try again',
  },
};

/**
 * Base class for content extractors
 */
export abstract class BaseExtractor {
  protected turndown: TurndownService;

  constructor() {
    this.turndown = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      emDelimiter: '_',
    });
  }

  /**
   * Platform name
   */
  abstract get platformName(): PlatformType;

  /**
   * Platform-specific selectors
   */
  abstract get selectors(): Record<string, string>;

  /**
   * Detect all posts on the page
   */
  abstract detectPosts(): HTMLElement[];

  /**
   * Extract author information from a post
   */
  abstract extractAuthor(postElement: HTMLElement): AuthorInfo;

  /**
   * Get the permalink for a post
   */
  abstract getPermalink(postElement: HTMLElement): string;

  /**
   * Find the best location to inject the save button
   */
  abstract findButtonInjectionPoint(postElement: HTMLElement): HTMLElement | null;

  /**
   * Generate a unique ID for a post element
   */
  getPostId(postElement: HTMLElement): string {
    // Try to find an existing ID
    const dataId = postElement.dataset.postId || postElement.id;
    if (dataId) return `${this.platformName}-${dataId}`;

    // Generate from permalink — use it as long as its pathname differs from
    // the current page.  On timelines the post path is a sub-path of the
    // profile URL (e.g. /user/posts/xxx vs /user) but is still unique.
    const permalink = this.getPermalink(postElement);
    if (permalink && permalink !== window.location.href) {
      try {
        const postUrl = new URL(permalink);
        if (postUrl.pathname !== window.location.pathname) {
          const pathId = postUrl.pathname.replace(/\//g, '-');
          if (pathId && pathId !== '-') {
            return `${this.platformName}${pathId}`;
          }
        }
      } catch {
        // Invalid URL, fall through to content hash
      }
    }

    // Fallback to hash of content
    const content = postElement.textContent?.slice(0, 200) || '';
    const hash = this.hashString(content);
    return `${this.platformName}-${hash}`;
  }

  /**
   * Extract all content from a post
   */
  async extractContent(postElement: HTMLElement): Promise<ExtractedContent> {
    await this.preparePost(postElement);
    const id = this.getPostId(postElement);
    const author = this.extractAuthor(postElement);
    const content = this.extractTextContent(postElement);
    const media = this.extractMedia(postElement);
    const metadata = this.extractMetadata(postElement);
    const url = this.getPermalink(postElement);

    return {
      id,
      platform: this.platformName,
      url,
      author,
      content,
      media,
      metadata,
      extractedAt: new Date(),
      rawHtml: postElement.outerHTML,
    };
  }

  /**
   * Extract text content in multiple formats
   */
  extractTextContent(postElement: HTMLElement): ContentFormats {
    const textSelector = this.selectors.postText;
    let textElement: Element | null = null;

    if (textSelector) {
      // Pick the candidate with the longest text content — avoids grabbing
      // short UI labels (e.g. the page name "Facebook") that appear first in
      // the DOM but are not the actual post body.
      const candidates = postElement.querySelectorAll(textSelector);
      let bestLen = 0;
      candidates.forEach((el) => {
        const len = (el.textContent || '').trim().length;
        if (len > bestLen) {
          bestLen = len;
          textElement = el;
        }
      });
    }

    const source = textElement || postElement;
    const html = source.innerHTML || '';
    const sanitizedHtml = DOMPurify.sanitize(html, {
      ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'a', 'ul', 'ol', 'li', 'blockquote'],
      ALLOWED_ATTR: ['href'],
    });

    const text = source.textContent?.trim() || '';
    const markdown = this.turndown.turndown(sanitizedHtml);

    return { text, html: sanitizedHtml, markdown };
  }

  /**
   * Extract media items from a post
   */
  extractMedia(postElement: HTMLElement): MediaItem[] {
    const media: MediaItem[] = [];

    // Extract images
    const imageSelector = this.selectors.image;
    if (imageSelector) {
      const images = postElement.querySelectorAll<HTMLImageElement>(imageSelector);
      images.forEach((img) => {
        const url = this.getBestImageUrl(img);
        if (url && !media.some((m) => m.url === url)) {
          media.push({
            type: 'image',
            url,
            alt: img.alt,
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
          });
        }
      });
    }

    // Extract videos
    const videoSelector = this.selectors.video;
    if (videoSelector) {
      const videos = postElement.querySelectorAll<HTMLVideoElement>(videoSelector);
      videos.forEach((video) => {
        const url = video.src || video.querySelector('source')?.src;
        if (url && !media.some((m) => m.url === url)) {
          media.push({
            type: 'video',
            url,
            thumbnailUrl: video.poster,
            width: video.videoWidth,
            height: video.videoHeight,
            duration: video.duration,
          });
        }
      });
    }

    return media;
  }

  /**
   * Extract metadata from a post
   */
  extractMetadata(postElement: HTMLElement): PostMetadata {
    const timestamp = this.extractTimestamp(postElement);
    const engagement = this.extractEngagement(postElement);
    const hashtags = this.extractHashtags(postElement);
    const mentions = this.extractMentions(postElement);

    return {
      timestamp,
      engagement,
      hashtags,
      mentions,
    };
  }

  /**
   * Extract timestamp from a post
   */
  extractTimestamp(postElement: HTMLElement): Date {
    const timestampSelector = this.selectors.timestamp;
    if (!timestampSelector) return new Date();

    const timeElement = postElement.querySelector(timestampSelector);
    if (!timeElement) return new Date();

    // Try datetime attribute
    const datetime = timeElement.getAttribute('datetime');
    if (datetime) {
      const date = new Date(datetime);
      if (!isNaN(date.getTime())) return date;
    }

    // Try data-utime (Facebook)
    const utime = timeElement.getAttribute('data-utime');
    if (utime) {
      const timestamp = parseInt(utime, 10) * 1000;
      return new Date(timestamp);
    }

    // Try to parse text content
    const text = timeElement.textContent?.trim();
    if (text) {
      const date = new Date(text);
      if (!isNaN(date.getTime())) return date;
    }

    return new Date();
  }

  /**
   * Extract engagement metrics
   */
  extractEngagement(postElement: HTMLElement): PostMetadata['engagement'] {
    return {
      likes: this.extractNumber(postElement, this.selectors.likes),
      shares: this.extractNumber(postElement, this.selectors.shares),
      comments: this.extractNumber(postElement, this.selectors.comments),
    };
  }

  /**
   * Extract hashtags from post content
   */
  extractHashtags(postElement: HTMLElement): string[] {
    const text = postElement.textContent || '';
    const hashtagRegex = /#[\w\u0080-\uFFFF]+/g;
    const matches = text.match(hashtagRegex) || [];
    return [...new Set(matches.map((tag) => tag.slice(1)))];
  }

  /**
   * Extract mentions from post content
   */
  extractMentions(postElement: HTMLElement): string[] {
    const text = postElement.textContent || '';
    const mentionRegex = /@[\w\u0080-\uFFFF]+/g;
    const matches = text.match(mentionRegex) || [];
    return [...new Set(matches.map((mention) => mention.slice(1)))];
  }

  /**
   * Hook that runs when Save is pressed, before anything is read from the post
   * (open "See more", make hidden links appear, and so on).
   */
  protected async preparePost(_postElement: HTMLElement): Promise<void> {}

  /**
   * Put the button into the action row. Override to choose its exact place.
   */
  protected placeButton(injectionPoint: HTMLElement, button: HTMLElement): void {
    injectionPoint.appendChild(button);
  }

  /**
   * Make sure a post has exactly one save button.
   *
   * The page itself is the only record of what has a button. Do not go by a post
   * ID here: IDs can come from the post's text, which changes while a reel plays
   * or a counter updates, and every change used to add one more button.
   */
  injectSaveButton(postElement: HTMLElement): void {
    const injectionPoint = this.findButtonInjectionPoint(postElement);
    if (!injectionPoint) return; // not loaded yet; the next page change tries again

    const existing = [
      ...new Set([
        ...injectionPoint.querySelectorAll('.social-saver-btn'),
        ...postElement.querySelectorAll('.social-saver-btn'),
      ]),
    ];
    if (existing.length > 0) {
      existing.slice(1).forEach((extra) => extra.remove());
      return;
    }

    const button = this.createSaveButton(postElement);
    const style = getComputedStyle(injectionPoint);
    if (style.flexDirection.startsWith('column') && injectionPoint.offsetWidth <= 120) {
      button.classList.add('vertical'); // reels and TikTok: a column of round icons
    }
    if (this.isLightColor(style.color)) button.classList.add('on-dark');
    this.placeButton(injectionPoint, button);
  }

  /**
   * Create the save button element
   */
  protected createSaveButton(postElement: HTMLElement): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'social-saver-btn';
    this.setButtonState(button, 'idle');
    button.addEventListener('click', (e) => this.handleSaveClick(e, postElement));
    return button;
  }

  /**
   * Show one of the button's states
   */
  protected setButtonState(button: HTMLElement, state: keyof typeof BUTTON_STATES): void {
    const { icon, text, title } = BUTTON_STATES[state];
    button.classList.remove('loading', 'success', 'error');
    if (state !== 'idle') button.classList.add(state);
    button.innerHTML = `
      <svg class="social-saver-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">${icon}</svg>
      <span class="social-saver-text">${text}</span>
    `;
    button.title = title;
    button.setAttribute('aria-label', title);
  }

  /**
   * Handle save button click
   */
  protected async handleSaveClick(event: Event, postElement: HTMLElement): Promise<void> {
    event.preventDefault();
    event.stopPropagation();

    const button = event.currentTarget as HTMLElement;
    if (button.classList.contains('loading')) return;

    try {
      this.setButtonState(button, 'loading');

      const content = await this.extractContent(postElement);

      // Send to background with retry — MV3 service workers can go to sleep,
      // causing "Extension context invalidated".  A short delay lets Chrome
      // wake the worker back up before we retry.
      let response: any;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          response = await chrome.runtime.sendMessage({
            type: 'SAVE_CONTENT',
            payload: content,
          });
          break;
        } catch (sendErr: any) {
          if (attempt === 2) throw sendErr;
          await new Promise((r) => setTimeout(r, 1000));
        }
      }

      if (!response?.success) throw new Error(response?.error || 'Save failed');
      this.setButtonState(button, 'success'); // stays, so saved posts are easy to tell apart
    } catch (error) {
      this.setButtonState(button, 'error');
      setTimeout(() => {
        if (button.classList.contains('error')) this.setButtonState(button, 'idle');
      }, 3000);
      console.error('[SocialMediaSaver] Save error:', error);
    }
  }

  // ==================== Helper Methods ====================

  /**
   * Get the best quality image URL
   */
  protected getBestImageUrl(img: HTMLImageElement): string {
    // Try srcset first
    const srcset = img.srcset;
    if (srcset) {
      const sources = srcset.split(',').map((s) => {
        const [url, size] = s.trim().split(' ');
        const width = parseInt(size?.replace('w', '') || '0', 10);
        return { url, width };
      });
      sources.sort((a, b) => b.width - a.width);
      if (sources[0]?.url) return sources[0].url;
    }

    // Try data-src (lazy loading)
    const dataSrc = img.dataset.src || img.dataset.lazySrc;
    if (dataSrc) return dataSrc;

    return img.src;
  }

  /**
   * Extract a number from an element
   */
  protected extractNumber(container: HTMLElement, selector?: string): number | undefined {
    if (!selector) return undefined;

    const element = container.querySelector(selector);
    if (!element) return undefined;

    const text = element.textContent || element.getAttribute('aria-label') || '';
    const match = text.match(/[\d,]+/);
    if (!match) return undefined;

    return parseInt(match[0].replace(/,/g, ''), 10);
  }

  /**
   * True for light text, which means the page behind it is dark
   */
  protected isLightColor(color: string): boolean {
    const [r, g, b] = (color.match(/[\d.]+/g) || ['0', '0', '0']).map(Number);
    return 0.299 * r + 0.587 * g + 0.114 * b > 140;
  }

  /**
   * Simple string hash
   */
  protected hashString(str: string): string {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(36);
  }
}

export default BaseExtractor;
