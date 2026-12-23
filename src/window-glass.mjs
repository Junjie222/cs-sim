/** Shader functions for window panes: how much they reflect, how that is toned, and the light of windows that shine. */
export const WINDOW = /* glsl */ `
// How much a pane is seen from the side: 0 head on, 1 at the edge.
float windowEdge( float facing ) {
  return 1.0 - clamp( facing, 0.0, 1.0 );
}

// Schlick's formula. rim: share head on, what the edge adds, power.
float windowPower( float edge, vec3 rim ) {
  // The power of 0 is not safe on every graphics card.
  return rim.x + rim.y * pow( max( edge, 1e-6 ), rim.z );
}

// A reflection given at three places. rim: head on, in between, at the edge.
float windowRanges( float edge, vec3 rim ) {
  float s = 2.0 * edge * edge;
  return s < 1.0 ? mix( rim.x, rim.y, s ) : mix( rim.y, rim.z, s - 1.0 );
}

// What the light on a pane does to its reflection. scale: how much it counts, the light that gives 0, steepness.
vec3 windowShare( vec3 light, vec3 scale, bool limit ) {
  vec3 lifted = ( light - scale.y ) * scale.z;
  if ( limit ) lifted = clamp( lifted, 0.0, 1.0 );
  return mix( vec3( 1.0 ), lifted, scale.x );
}

// Contrast first, then saturation. Both may lie outside 0 to 1, so only the end result is kept from going below 0.
vec3 windowTone( vec3 colour, float contrast, float saturation ) {
  vec3 toned = mix( colour, colour * colour, contrast );
  float grey = dot( toned, vec3( 0.299, 0.587, 0.114 ) );
  return max( mix( vec3( grey ), toned, saturation ), 0.0 );
}

// What is added for a window that shines by itself: its own picture, less the light that lies on it.
vec3 windowGlow( vec3 picture, vec3 lit, float mask, vec3 tint ) {
  float strength = 8.0 * mask;
  return picture * tint * strength - lit * clamp( strength, 0.0, 1.0 );
}
`;
