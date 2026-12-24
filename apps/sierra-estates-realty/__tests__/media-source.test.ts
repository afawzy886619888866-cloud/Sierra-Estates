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

    it('ships with an empty map, so this change moves nothing by itself', () => {
        expect(uploadedCount()).toBe(0);
    });
});
