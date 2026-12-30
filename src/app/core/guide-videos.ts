import { PreviewVideo } from '../shared/video-preview/video-preview.component';

const STORAGE_FOLDER =
  'https://firebasestorage.googleapis.com/v0/b/hobby-hut-dev.appspot.com/o/setting_videos%2F';

/**
 * The "How-to" videos shown until the client saves a list on the admin page, and when that
 * list cannot be loaded. Keep in step with DEFAULT_VIDEOS in admin/app.js.
 */
export const DEFAULT_GUIDE_VIDEOS: PreviewVideo[] = [
  {
    title: 'Gary',
    src: `${STORAGE_FOLDER}Gary.mp4?alt=media&token=d4380dae-fd45-411a-8002-6c982854b733`,
    thumbnail: 'assets/setting_video/garry_thumbnail.jpeg',
  },
  {
    title: 'Barry',
    src: `${STORAGE_FOLDER}Barry.mp4?alt=media&token=d372a753-ee0d-43d5-b6f9-5e5c5bb66059`,
    thumbnail: 'assets/setting_video/baary_thumnail.jpeg',
  },
  {
    title: 'Jane',
    src: `${STORAGE_FOLDER}Jane_01.mp4?alt=media&token=97c06bbb-9250-4292-a25d-4185b6b58862`,
    thumbnail: 'assets/setting_video/jane_thumbnail.jpeg',
  },
  {
    title: 'Jenny',
    src: `${STORAGE_FOLDER}Jenny.mp4?alt=media&token=567b10f1-4d15-46b5-b8e0-566439129f3b`,
    thumbnail: 'assets/setting_video/jenny_thumbnail.jpeg',
  },
];

/**
 * Reads the videos out of appContent/settingsVideos. Without a saved list the built-in
 * videos are used; an empty list means the client removed them all.
 */
export function parseGuideVideos(data: any): PreviewVideo[] {
  if (!Array.isArray(data?.videos)) {
    return DEFAULT_GUIDE_VIDEOS;
  }
  return data.videos
    .filter((video) => video?.src && video.thumbnail)
    .map(({ title, src, thumbnail }) => ({ title: title || '', src, thumbnail }));
}
