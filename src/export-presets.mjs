// One-click render settings. Each preset sets every listed control; the rest (speed, overlays, sound) stay as they are.
export const EXPORT_PRESET_FIELDS = ['video-resolution', 'video-aspect', 'video-fps', 'video-quality', 'video-blend',
  'video-shutter', 'video-fade-in', 'video-fade-out'];

const plain = { 'video-blend': '1', 'video-shutter': '1', 'video-fade-in': '0', 'video-fade-out': '0' };

export const EXPORT_PRESETS = {
  youtube: { name: 'YouTube 1080p60', values: { 'video-resolution': '1080', 'video-aspect': '16:9', 'video-fps': '60',
    'video-quality': 'high', ...plain } },
  shorts: { name: 'Shorts / TikTok 9:16', values: { 'video-resolution': '1080', 'video-aspect': '9:16', 'video-fps': '60',
    'video-quality': 'high', ...plain } },
  frag: { name: 'Frag movie (blended)', values: { 'video-resolution': '1080', 'video-aspect': '16:9', 'video-fps': '60',
    'video-quality': 'max', 'video-blend': '16', 'video-shutter': '1', 'video-fade-in': '0.5', 'video-fade-out': '0.5' } },
  cinematic: { name: 'Cinematic 24 fps', values: { 'video-resolution': '1080', 'video-aspect': '21:9', 'video-fps': '24',
    'video-quality': 'max', 'video-blend': '16', 'video-shutter': '0.5', 'video-fade-in': '1', 'video-fade-out': '1' } },
  discord: { name: 'Discord (under 10 MB)', values: { 'video-resolution': '720', 'video-aspect': '16:9', 'video-fps': '60',
    'video-quality': 'size-10', ...plain } },
  uhd: { name: '4K60 max', values: { 'video-resolution': '2160', 'video-aspect': '16:9', 'video-fps': '60',
    'video-quality': 'max', ...plain } },
};

// The preset whose every value matches the controls, or 'custom'.
export function matchExportPreset(values) {
  for (const [id, preset] of Object.entries(EXPORT_PRESETS)) {
    if (EXPORT_PRESET_FIELDS.every(field => String(values[field]) === preset.values[field])) return id;
  }
  return 'custom';
}
