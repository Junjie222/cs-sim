// The lighting of the lamps and beach foam as GLSL functions, from published maths. Each string stands on its own.
// local-scene.mjs (lamps) and cs-source1.mjs (foam) put them into their shaders.

// Inverse-square light with a clamped near distance: Karis, "Real Shading in Unreal Engine 4" (2013);
// Lagarde and de Rousiers, "Moving Frostbite to PBR" (2014).
export const LAMP = /* glsl */`
// Unit vector along v. Where v has no length there is no direction, so the caller says what to use.
vec3 lmDirection( vec3 v, float squared, vec3 otherwise ) {
  return squared > 1e-12 ? v * inversesqrt( squared ) : otherwise;
}

float lampReach( vec4 place, vec4 fades, vec4 axis, vec4 tube, vec3 point, float depth, out vec3 toLamp ) {
  float reach = 1.0;
  if ( fades.x > 0.0 ) reach = clamp( depth * fades.x, 0.0, 1.0 );
  if ( fades.y > 0.0 ) reach *= clamp( ( 1.0 - depth ) * fades.y, 0.0, 1.0 );

  toLamp = place.xyz;
  if ( place.w == 0.0 ) return reach;

  vec3 offset = place.xyz - point;
  float squared = dot( offset, offset );
  // A point inside the lamp counts as straight in front of it.
  toLamp = lmDirection( offset, squared, - axis.xyz );

  // Same as min( 1, place.w / squared ), but the divisor is never 0.
  reach *= place.w / max( squared, place.w );
  reach *= clamp( fades.z + fades.w * sqrt( squared ), 0.0, 1.0 );

  // The nearest point of the tube is place + along * tube, with along in -1..1. A tube without length gives 0.
  float along = clamp( - dot( offset, tube.xyz ) / max( dot( tube.xyz, tube.xyz ), 1e-12 ), - 1.0, 1.0 );
  vec3 nearest = offset + along * tube.xyz;
  float c = dot( axis.xyz, lmDirection( nearest, dot( nearest, nearest ), - axis.xyz ) );
  return reach * clamp( axis.w + tube.w * c, 0.0, 1.0 );
}
`;

// Superellipse barn doors: Gritz, "uberlight", in Apodaca and Gritz, "Advanced RenderMan" (1999);
// Pellacini and Vidimce, "Cinematic Lighting", GPU Gems (2004).
export const MASK = /* glsl */`
// How many times the superellipse with half axes 1 has to grow to pass through p: ( x^n + y^n )^( 1/n ), p >= 0.
// The larger side is taken out first, so a high power of a small number cannot vanish.
float lmGrowth( vec2 p, float n ) {
  float large = max( max( p.x, p.y ), 1e-6 );
  return large * pow( 1.0 + pow( min( p.x, p.y ) / large, n ), 1.0 / n );
}

float lampMask( vec4 shape, vec2 at ) {
  vec2 p = abs( at );

  if ( shape.z <= 0.0 ) {
    vec2 lit = clamp( ( 1.0 - p ) / max( 1.0 - shape.xy, 1e-6 ), 0.0, 1.0 );
    lit *= lit * ( 3.0 - 2.0 * lit );
    return lit.x * lit.y;
  }

  float n = 2.0 / max( shape.z, 0.01 );
  float outer = lmGrowth( p, n );
  float inner = max( lmGrowth( p / max( shape.xy, 1e-4 ), n ), 1e-3 );
  // With the point at distance 1 along its ray, the edges are crossed at 1 / inner and 1 / outer.
  // This is ( 1 / outer - 1 ) / ( 1 / outer - 1 / inner ) without the divisions: 1 at the inner edge, 0 at the outer.
  // The lower limits light the centre and make a hard end where the edges coincide.
  float lit = clamp( inner * ( 1.0 - outer ) / max( inner - outer, 1e-6 ), 0.0, 1.0 );
  return lit * lit * ( 3.0 - 2.0 * lit );
}
`;

export const FOAM = /* glsl */`
// One wash. phase 0..1 is its whole life, stir -1..1.
float lmWash( sampler2D picture, vec2 at, float phase, float stir ) {
  // The water's edge is thrown up the beach and falls back like a ball on a slope: a parabola,
  // steep on the way up and wide on the way back. It is 0 at both ends, so the loop has no jump.
  const float turn = 0.22;
  float since = phase - turn;
  float age = since / ( since < 0.0 ? turn : 1.0 - turn );
  float run = 1.0 - age * age;

  // The picture stretches with the run, so the foam travels with the water and never leaves the picture.
  vec3 masks = texture( picture, vec2( at.x * ( 1.0 - 0.25 * run ), at.y ) ).rgb;
  float front = run * ( 0.6 + 0.33 * masks.b + 0.04 * stir );
  float covered = smoothstep( 0.0, 0.05, front - at.x );

  // On the way back the foam breaks up: only the thicker parts of the picture stay.
  float worn = 0.7 * max( age, 0.0 );
  float foam = smoothstep( worn, worn + 0.5, masks.r );
  float strength = min( run, 1.0 - age );
  return foam * covered * strength * ( 1.0 - 0.6 * clamp( at.x, 0.0, 1.0 ) );
}

float foamWash( sampler2D picture, vec2 at, float seconds ) {
  float phase = fract( seconds / 16.0 );
  // The stirring drifts one picture along the beach per wash, so it closes the loop too.
  float stir = 2.0 * texture( picture, vec2( at.x, at.y + phase ) ).g - 1.0;
  float first = lmWash( picture, at, phase, stir );
  float second = lmWash( picture, at + vec2( 0.0, 0.5 ), fract( phase + 0.5 ), stir );
  return first + second - first * second;
}
`;
