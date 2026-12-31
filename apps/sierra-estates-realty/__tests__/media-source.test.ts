/**
 * Tests: a photo is served from the bucket when it is there, and from its source
 * when it is not (2026-12-24).
 *
 * The risk this pins down is a half-done migration: 335 photos move, one upload
 * fails, and the site shows a broken image instead of the photo it used to show.
 * The map is read at build time and a missing key falls back to the source URL,
 * so a failed upload degrades to today's behaviour rather than to a hole.
 */
import { mediaUrl, mediaUrls, uploadedKey, uploadedCount, mediaBaseUrl, DEFAULT_MEDIA_BASE_URL } from '@/lib/media/media-source';

const SOURCE = 'https://propertyfinder.example/photos/unit-1.jpg';

describe('media source', () => {
    it('leaves a source that was never uploaded exactly as it is', () => {
        expect(uploadedKey(SOURCE)).toBeNull();
        expect(mediaUrl(SOURCE)).toBe(SOURCE);
        expect(mediaUrls([SOURCE, SOURCE])).toEqual([SOURCE, SOURCE]);
    });

    it('defaults the base to the media host and lets the environment override it', () => {
        expect(mediaBaseUrl({})).toBe(DEFAULT_MEDIA_BASE_URL);
        expect(mediaBaseUrl({ NEXT_PUBLIC_MEDIA_BASE_URL: 'https://cdn.example/' })).toBe('https://cdn.example/');
    });

    it('resolves uploaded photos to the R2 media host', () => {
        expect(uploadedCount()).toBeGreaterThan(0);
        const unsplash = 'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80';
        expect(uploadedKey(unsplash)).toBe('images/14/14d9a5340fd4e8d561772235b1a337bafa04cb597bd1025cfded651c4c475fe0.jpg');
        expect(mediaUrl(unsplash)).toBe(
            `${DEFAULT_MEDIA_BASE_URL}/images/14/14d9a5340fd4e8d561772235b1a337bafa04cb597bd1025cfded651c4c475fe0.jpg`
        );
    });
});
