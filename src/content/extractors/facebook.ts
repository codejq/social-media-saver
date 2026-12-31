import { BaseExtractor } from './base-extractor';
import type { PlatformType, AuthorInfo, MediaItem, ContentFormats, PostMetadata } from '@/types';
import DOMPurify from 'dompurify';

/**
 * Facebook content extractor.
 *
 * Facebook has two layouts that matter here (checked on the live site, 31 Dec 2026):
 *
 * - Posts (feed, profile, single post): Facebook marks the parts of a post with
 *   data-ad-rendering-role: profile_name, story_message, like_button, comment_button,
 *   share_button. These don't depend on the language, unlike aria-labels ("Like" became
 *   "React with Like to <name>"). Likes on comments don't have the marker. Each post is
 *   a div[aria-posinset]; it is emptied while far off screen and filled again later.
 * - Reels (/reel/<id>): none of those markers. A [data-video-id] element, and next to it
 *   a narrow column of round buttons. The next reel is already on the page.
 */
const role = (name: string) => `[data-ad-rendering-role="${name}"]`;

const POST_LINK = /\/posts\/|\/permalink\.php|story_fbid=|\/videos\/|\/reel\/\d|\/watch\/?\?v=|\/permalink\/|pfbid/i;
const PHOTO_LINK = /\/photo(\.php)?\/?\?(.*&)?fbid=|\/photos\//i;
const SEE_MORE = ['see more', 'عرض المزيد', 'المزيد', 'voir plus', 'mehr anzeigen', 'ver más', 'ver mais', 'devamını gör', 'lihat selengkapnya', 'और देखें'];

export class FacebookExtractor extends BaseExtractor {
  get platformName(): PlatformType {
    return 'facebook';
  }

  get selectors(): Record<string, string> {
    return {
      post: '[aria-posinset], [data-video-id]',
      postText: `${role('story_message')}, [data-ad-preview="message"], [data-ad-comet-preview="message"], [dir="auto"]`,
    };
  }

  // ==================== Finding posts ====================

  detectPosts(): HTMLElement[] {
    const posts = new Set<HTMLElement>();

    document.querySelectorAll<HTMLElement>(role('like_button')).forEach((like) => {
      const row = this.actionRow(like);
      const post = row && this.postAround(row);
      if (post) posts.add(post);
    });

    if (this.onReelPage()) {
      document.querySelectorAll<HTMLElement>('[data-video-id]').forEach((video) => {
        if (video.closest('[aria-posinset]')) return;
        const reel = this.reelAround(video);
        if (reel) posts.add(reel);
      });
    }

    return [...posts];
  }

  private onReelPage(): boolean {
    return /^\/reel(\/|$)/.test(window.location.pathname);
  }

  /** The smallest element around a Like button that also holds Comment or Share. */
  private actionRow(like: Element): HTMLElement | null {
    const others = `${role('comment_button')}, ${role('share_button')}`;
    let el = like.parentElement;
    for (let i = 0; el && i < 12; i++, el = el.parentElement) {
      if (el.querySelector(others)) return el;
    }
    return null;
  }

  private postAround(row: HTMLElement): HTMLElement | null {
    const known = row.closest<HTMLElement>('[aria-posinset], [role="dialog"]');
    if (known) return known;
    // A post on its own page has no wrapper: go up to the part that has the author too.
    let el = row.parentElement;
    while (el && el !== document.body) {
      if (el.querySelector(role('profile_name'))) return el;
      el = el.parentElement;
    }
    return null;
  }

  /** The smallest element around a reel's video that has its button column, and no other reel. */
  private reelAround(video: HTMLElement): HTMLElement | null {
    let el = video.parentElement;
    while (el && el !== document.body) {
      if (el.querySelectorAll('[data-video-id]').length > 1) return null;
      if (this.reelColumn(el)) return el;
      el = el.parentElement;
    }
    return null;
  }

  private reelColumn(reel: HTMLElement): HTMLElement | null {
    for (const button of reel.querySelectorAll('[role="button"]')) {
      let el = button.parentElement;
      for (let i = 0; el && el !== reel && i < 5; i++, el = el.parentElement) {
        if (
          this.buttonCells(el).length >= 3 &&
          el.offsetWidth <= 120 &&
          getComputedStyle(el).flexDirection === 'column'
        ) {
          return el;
        }
      }
    }
    return null;
  }

  private buttonCells(column: HTMLElement): HTMLElement[] {
    return ([...column.children] as HTMLElement[]).filter((c) => c.querySelector('[role="button"]'));
  }

  private postRow(post: HTMLElement): HTMLElement | null {
    const like = post.querySelector(role('like_button'));
    return like && this.actionRow(like);
  }

  findButtonInjectionPoint(postElement: HTMLElement): HTMLElement | null {
    return this.postRow(postElement) || (this.onReelPage() ? this.reelColumn(postElement) : null);
  }

  /** After Share in a post's row; above "More options" in a reel's column. */
  protected placeButton(point: HTMLElement, button: HTMLElement): void {
    const last =
      point.querySelector(role('share_button')) || point.querySelector(role('comment_button'));
    if (last) {
      const cell = [...point.children].find((c) => c.contains(last));
      point.insertBefore(button, cell ? cell.nextSibling : null);
      return;
    }
    const cells = this.buttonCells(point);
    point.insertBefore(button, cells.length > 3 ? cells[cells.length - 1] : null);
  }

  // ==================== Reading a post ====================

  /** Comments are articles inside the post. The post's own article has the author's name. */
  private inComment(post: HTMLElement, node: Element): boolean {
    const article = node.closest('[role="article"]');
    return !!(
      article &&
      article !== post &&
      post.contains(article) &&
      !article.querySelector(role('profile_name'))
    );
  }

  protected async preparePost(post: HTMLElement): Promise<void> {
    await this.revealLinks(post);

    for (const button of post.querySelectorAll<HTMLElement>('[role="button"]')) {
      const text = (button.textContent || '').trim().toLowerCase().replace(/^[.…\s]+|[.…\s]+$/g, '');
      if (SEE_MORE.includes(text) && !this.inComment(post, button)) {
        button.click();
        await new Promise((r) => setTimeout(r, 300));
        break;
      }
    }
  }

  /**
   * Facebook gives a post's date link its real address only when the mouse is over it.
   * Before that it is "#", or a profile address ending in "#...".
   */
  private async revealLinks(post: HTMLElement): Promise<void> {
    const isHidden = (a: HTMLAnchorElement) => {
      const href = a.getAttribute('href') || '#';
      return href.includes('#') && !POST_LINK.test(href) && !PHOTO_LINK.test(href);
    };
    const hidden = [...post.querySelectorAll('a')]
      .filter((a) => isHidden(a) && !this.inComment(post, a))
      .slice(0, 8);
    if (hidden.length === 0) return;

    hidden.forEach((a) => {
      ['pointerover', 'mouseover', 'mouseenter'].forEach((type) =>
        a.dispatchEvent(new MouseEvent(type, { bubbles: type !== 'mouseenter' }))
      );
      a.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    const until = Date.now() + 1500;
    do {
      await new Promise((r) => setTimeout(r, 100));
    } while (Date.now() < until && !this.findPostLink(post));
    hidden.forEach((a) => a.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
  }

  private cleanLink(href: string): string {
    const url = new URL(href, window.location.href);
    const clean = new URL(url.pathname, url.origin);
    ['story_fbid', 'id', 'v', 'fbid', 'set'].forEach((key) => {
      const value = url.searchParams.get(key);
      if (value) clean.searchParams.set(key, value);
    });
    return clean.toString();
  }

  private findPostLink(post: HTMLElement): string | null {
    let photo: string | null = null;
    for (const a of post.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      if (this.inComment(post, a)) continue;
      const href = a.getAttribute('href') || '';
      if (!/^\/|^https:\/\/([\w-]+\.)?facebook\.com\//.test(href)) continue;
      if (POST_LINK.test(href)) return this.cleanLink(href);
      if (!photo && PHOTO_LINK.test(href)) photo = this.cleanLink(href);
    }
    return photo;
  }

  getPermalink(postElement: HTMLElement): string {
    if (!this.postRow(postElement)) {
      const id = postElement.querySelector<HTMLElement>('[data-video-id]')?.dataset.videoId;
      if (id) return `https://www.facebook.com/reel/${id}`;
    }
    const here = window.location.href;
    return this.findPostLink(postElement) || (POST_LINK.test(here) ? this.cleanLink(here) : here);
  }

  /** From the post's address, with its numbers: /photo/?fbid=1 and /photo/?fbid=2 differ. */
  getPostId(postElement: HTMLElement): string {
    const link = this.getPermalink(postElement);
    if (POST_LINK.test(link) || PHOTO_LINK.test(link)) {
      const url = new URL(link);
      const ids = ['story_fbid', 'fbid', 'v'].map((k) => url.searchParams.get(k)).filter(Boolean);
      return ['facebook' + url.pathname.replace(/\//g, '-').replace(/-$/, ''), ...ids].join('-');
    }
    return `facebook-${this.hashString(this.extractTextContent(postElement).text.slice(0, 200))}`;
  }

  extractAuthor(postElement: HTMLElement): AuthorInfo {
    const links = [
      ...postElement.querySelectorAll<HTMLAnchorElement>(`${role('profile_name')} a[href]`),
      ...postElement.querySelectorAll<HTMLAnchorElement>('h2 a[href], h3 a[href], h4 a[href]'),
      ...postElement.querySelectorAll<HTMLAnchorElement>('a[href]'),
    ];
    const link = links.find((a) => a.textContent?.trim() && !this.inComment(postElement, a));
    const name =
      link?.textContent?.trim() ||
      postElement.querySelector(role('profile_name'))?.textContent?.trim() ||
      'Unknown';

    let profileUrl = '';
    let username: string | undefined;
    if (link) {
      const url = new URL(link.href);
      const id = url.pathname === '/profile.php' ? url.searchParams.get('id') : null;
      profileUrl = url.origin + url.pathname + (id ? `?id=${id}` : '');
      username = id || url.pathname.split('/').filter(Boolean).pop();
    }

    // Profile pictures are drawn as an <image> inside an SVG
    const picture = postElement.querySelector('svg image');
    const avatarUrl =
      picture?.getAttribute('xlink:href') || picture?.getAttribute('href') || undefined;

    return {
      id: username || this.hashString(name),
      name,
      username,
      profileUrl,
      avatarUrl,
      verified: !!postElement.querySelector('[aria-label*="Verified" i], [title*="Verified" i]'),
    };
  }

  extractTextContent(postElement: HTMLElement): ContentFormats {
    let source: HTMLElement | null = null;
    for (const el of postElement.querySelectorAll<HTMLElement>(role('story_message'))) {
      if (!this.inComment(postElement, el)) {
        source = el;
        break;
      }
    }
    if (!source) {
      // No marked message (reels, photo posts): the longest text that isn't a name or a button
      const column = this.postRow(postElement) || this.reelColumn(postElement); // counts
      let best = 0;
      postElement.querySelectorAll<HTMLElement>('[dir="auto"]').forEach((el) => {
        if (this.inComment(postElement, el) || column?.contains(el)) return;
        if (el.closest(`a, h2, h3, h4, ${role('profile_name')}, .social-saver-btn`)) return;
        const length = (el.textContent || '').trim().length;
        if (length > best) {
          best = length;
          source = el;
        }
      });
    }
    if (!source) return { text: '', html: '', markdown: '' };

    // Work on a copy: emoji are small pictures with the emoji as alt text, and
    // "See more" / "See less" is a button inside the text.
    const copy = source.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('img[alt]').forEach((img) => {
      const alt = img.getAttribute('alt') || '';
      if (alt.length <= 16) img.replaceWith(document.createTextNode(alt));
    });
    copy.querySelectorAll('[role="button"]').forEach((b) => {
      if ((b.textContent || '').trim().length < 25) b.remove();
    });

    const html = DOMPurify.sanitize(copy.innerHTML.replace(/<(\/?)div\b[^>]*>/g, '<$1p>'), {
      ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'a', 'ul', 'ol', 'li', 'blockquote'],
      ALLOWED_ATTR: ['href'],
    });

    // innerText keeps line breaks, but only for elements that are on the page
    copy.style.cssText = 'position:fixed;left:-10000px;top:0;width:600px';
    document.body.appendChild(copy);
    const text = copy.innerText.trim();
    copy.remove();

    return { text, html, markdown: this.turndown.turndown(html) };
  }

  extractMedia(postElement: HTMLElement): MediaItem[] {
    const media: MediaItem[] = [];
    const add = (item: MediaItem) => {
      if (item.url && !media.some((m) => m.url === item.url)) media.push(item);
    };

    postElement.querySelectorAll<HTMLImageElement>('img[src]').forEach((img) => {
      if (this.inComment(postElement, img)) return;
      const url = this.getBestImageUrl(img);
      if (!/^https:\/\/[^/]*fbcdn\.net\//.test(url) || /\/(rsrc\.php|images\/emoji|emoji\.php)/.test(url)) return;
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (width && height && width < 100 && height < 100) return; // icons, small avatars
      add({ type: 'image', url, alt: img.alt, width, height });
    });

    postElement.querySelectorAll<HTMLElement>('div[style*="background-image"]').forEach((div) => {
      const url = div.style.backgroundImage.match(/url\(["']?(https:[^"')]+)/)?.[1];
      if (url?.includes('fbcdn.net') && !url.includes('rsrc.php') && !this.inComment(postElement, div)) {
        add({ type: 'image', url });
      }
    });

    postElement.querySelectorAll<HTMLVideoElement>('video').forEach((video) => {
      if (this.inComment(postElement, video)) return;
      const url = video.currentSrc || video.src;
      // "blob:" addresses work only inside this page, so there is nothing to save from them
      if (/^https:/.test(url)) {
        add({
          type: 'video',
          url,
          thumbnailUrl: video.poster,
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.duration,
        });
      } else if (/^https:/.test(video.poster)) {
        add({ type: 'image', url: video.poster });
      }
    });

    return media;
  }

  extractEngagement(postElement: HTMLElement): PostMetadata['engagement'] {
    const row = this.postRow(postElement);
    const column = row ? null : this.reelColumn(postElement);
    const cells = column ? this.buttonCells(column) : [];
    const count = (name: string, index: number) => {
      const marker = row?.querySelector(role(name));
      const cell = row
        ? marker && [...row.children].find((c) => c.contains(marker))
        : cells[index];
      const match = (cell?.textContent || '').match(/([\d.,]+)\s*([KM])?/i);
      if (!match) return undefined;
      if (!match[2]) return parseInt(match[1].replace(/[.,]/g, ''), 10);
      return Math.round(parseFloat(match[1].replace(',', '.')) * (/k/i.test(match[2]) ? 1e3 : 1e6));
    };
    return {
      likes: count('like_button', 0),
      comments: count('comment_button', 1),
      shares: count('share_button', 2),
    };
  }

  /** Facebook shows "9 minutes ago" or "3h"; other dates are not read, so now is used. */
  extractTimestamp(postElement: HTMLElement): Date {
    const units: Record<string, number> = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 };
    for (const a of postElement.querySelectorAll('a')) {
      if (this.inComment(postElement, a)) continue;
      const text = (a.innerText || '').trim().toLowerCase();
      const match =
        text.match(/^(?:about )?(an?|\d+) (m)inutes? ago/) ||
        text.match(/^(?:about )?(an?|\d+) (h|d|w)(?:our|ay|eek)s? ago/) ||
        text.match(/^(\d+)\s?(m|h|d|w)$/);
      if (match) return new Date(Date.now() - (parseInt(match[1], 10) || 1) * units[match[2]]);
    }
    return new Date();
  }
}

export default FacebookExtractor;
