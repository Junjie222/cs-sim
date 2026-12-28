// The other words a setting is found by in the search: what players and video editors also call it, and the names it had here before.
// Names count more than these (fuzzy-search.mjs), so a word may stand at more than one place.

/** By tab, by the id of a fold (editor-rooms.mjs), and by the title of a section with one of its own. */
export const FOLD_WORDS = Object.freeze({
  camera: 'cameras view tab', scene: 'world map tab', look: 'grade grading colour color filter effects tab', time: 'speed timing tab',
  hud: 'overlay overlays hud and overlays player hud killfeed kill feed crosshair speedometer velocity indicators speed colours position size tab',
  view: 'follow track player watch pov first person third person spectate', cameras: 'angles multicam more', lens: 'fov zoom focal length field of view and roll',
  keys: 'keys selected keyframe campath every key this key timing to the next key list easing ease curve bezier', path: 'whole path campath cine spline dolly for other programs',
  moves: 'ready-made moves shots orbit whip pan dolly', cuts: 'cuts and split screen shots multicam edit', hand: 'handheld and feel shaky cam wobble bodycam',
  fly: 'flying and recording fly noclip freecam drone', people: 'people actors bots person', cues: 'things that go off cues grenades explosion smoke flash fire molotov sound',
  sky: 'sky and light sun skybox lighting night day', weather: 'rain snow fog storm lightning dust', lights: 'film lights lamp spot light',
  hide: 'show and hide remove hidden', weapon: 'weapon in hand gun fov offset bob arms skin knife', ragdoll: 'how bodies fall corpses death bodies physics gravity',
  preset: 'filters lut save copy look paste look', blur: 'shutter rsmb', colour: 'color grading saturation contrast even exposure exposure', focus: 'focus dof blur background aperture',
  glow: 'glow halation lens flare', glass: 'film grain vignette chromatic aberration sharpen', frame: 'frame and fades black bars cinema bars', styles: 'style special effect shader vhs cartoon',
  cast: 'players and world xray walls chroma key greenscreen wallhack', kills: 'on kills kill effect shockwave flash', speed: 'slow motion slowmo slow-mo ramp velocity',
  holds: 'freeze frame bullet time pause reverse', length: 'length and loop crop cut in out marks', markers: 'markers and highlights flags', sound: 'audio volume mute',
  versions: 'variants alternatives', exportSaving: 'name and folder saving output path', exportMotion: 'blur frame blending resampling shutter',
  exportFades: 'blur and fades fade in out black', exportLayers: 'extra layers depth matte alpha greenscreen passes', exportStill: 'pictures still frame png thumbnail', renderList: 'render list batch queue',
  'Saved positions': 'saved views bookmarks', Guides: 'framing guides thirds grid safe area', 'Import / export camera': 'camera for other programs blender after effects', 'Time of day': 'sun over time lapse day night',
  'Auto exposure': 'even exposure', 'Record camera': 'record a flight', 'Easing curve': 'timing to the next key bezier', 'Selected keyframe': 'this key numbers position angle', Movement: 'highlights jumps bhops',
  'Slow motion': 'slowmo slow-mo ramp velocity dip', Range: 'what to film', Video: 'picture mp4 prores render size shape',
});
/** By the name of a setting. */
export const SETTING_WORDS = Object.freeze({
  'Full HUD': 'player hud health ammo radar money', 'Kill feed': 'killfeed kills frags notices', Crosshair: 'xhair aim', Speed: 'velocity speedometer counter ups u/s', 'Key hints (EB, JB, PX)': 'hold buttons edgebug jumpbug pixelsurf keys keystrokes indicators',
  'Jump stats': 'take-off speed and distance of a jump longjump lj takeoff', Viewmodel: 'weapon gun hide the weapon in first person', 'Bot ESP': 'wallhack boxes xray', Position: 'overlay place', Size: 'overlay size scale', 'Speed colours': 'colour the speed and hits color',
  Mode: 'follow track player who what it follows target lock orbit watch eyes attached mount', Ease: 'keyframe easing interpolation smooth linear', Target: 'who what it follows', 'Field of view': 'fov zoom', 'Focal length': 'lens mm', Roll: 'tilt dutch angle', Interpolation: 'between keys spline linear smooth', Duration: 'length', Blend: 'glide in transition', Smoothing: 'glide inertia',
  'Walk mode': 'walk on the ground collision', Shake: 'handheld shake amount', Pace: 'handheld shake speed', 'Shake preset': 'handheld style bodycam', 'Show guides': 'thirds grid', 'Split screen': 'side by side compare',
  Exposure: 'brightness light', 'Motion blur': 'shutter', Letterbox: 'black bars 2.39 cinema', 'F-stop': 'aperture', 'Blur amount': 'dof bokeh', 'Anamorphic flare': 'light streak', 'Chromatic aberration': 'lens fringe rgb split', Bloom: 'glow', 'Bloom size': 'glow size',
  'Floor reflections': 'glossy floors', 'Ground fog': 'height fog', 'Ground fog height': 'fog height layer', Dust: 'dust motes', 'X-ray': 'through walls xray', 'Custom viewmodel for this take': 'own viewmodel', Sway: 'look sway', 'Lower amount': 'run lowering',
  Format: 'save as mp4 png prores', Resolution: 'size 4k 1080p', 'Aspect ratio': 'shape vertical 9:16', 'Playback speed': 'whole video speed', 'Frame rate': 'fps', 'Game sound': 'audio', 'New folder for each video': 'make a folder', 'Skip save dialog': 'save without asking', Samples: 'frame blending',
  'Focus aid': 'peaking depth colours', 'Slow motion sound': 'in slow motion audio', 'Loop playback': 'repeat', 'Fade in': 'black', 'Fade out': 'black', 'Selective colour': 'colour that stays sin city', Outlines: 'ink',
});
