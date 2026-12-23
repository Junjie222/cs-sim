// CS2's world materials for the batched map: one shader family that reads its parameters from the material table and
// its textures from the arrays. The formulas are ports of ValveResourceFormat (MIT): csgo_environment(_blend),
// csgo_lightmappedgeneric and the generic model shaders. three keeps its lights, sun shadow, tone mapping and colour
// chunks, so the scene look, the placed sun and the debug views work on these materials as on any other.
import * as THREE from 'three'
import { WORLD_TABLE_GLSL, WORLD_UNPACK_GLSL } from './map-material-table.mjs'
import { WORLD_LIGHT_GLSL } from './map-native-light.mjs'

/** Source units per metre; three's (x, y, z) are Source's (y, z, x). */
export const SOURCE_UNITS = 39.37007874

/**
 * What draws together. `rich` keeps the few surfaces with a third layer, planar mapping or detail per layer apart (5% of
 * Train): those take the program of everything else from 4 to 12 seconds to compile.
 */
export function worldBatchKey(material, arrays, hasLightmap) {
  const rich = material.family === 'E' && (material.layers.length > 2 || material.overlay?.uv === 0 || material.layers.some(layer => layer.uv === 0 || layer.detail))
  const key = { family: material.family, masked: material.masked, doubleSided: material.doubleSided, rich, light: hasLightmap ? 'map' : 'probe', arrays }
  key.id = `${key.family}${key.rich ? 'r' : ''}${key.masked ? 'm' : ''}${key.doubleSided ? 'd' : ''}|${key.light}|C${arrays.C}|N${arrays.N}|H${arrays.H}|X${arrays.X}`
  return key
}

const VERTEX_PARS = `
  attribute highp uvec2 worldId;
  flat varying highp uint vWorldId;
  varying vec2 vWorldUv;
  #ifdef WORLD_LIGHTMAP
    attribute vec2 worldLight;
    centroid varying vec2 vWorldLight;
  #endif
  #ifdef WORLD_PAINT
    attribute vec4 worldPaint;
    varying vec4 vWorldPaint;
  #endif
  #ifdef WORLD_COLOR
    attribute vec4 worldColor;
    varying vec4 vWorldColor;
  #endif
  #ifdef WORLD_UV2
    attribute vec2 worldUv2;
    varying vec2 vWorldUv2;
  #endif
`
const VERTEX_MAIN = `
  vWorldId = worldId.x;
  vWorldUv = uv;
  #ifdef WORLD_LIGHTMAP
    vWorldLight = worldLight;
  #endif
  #ifdef WORLD_PAINT
    vWorldPaint = worldPaint;
  #endif
  #ifdef WORLD_COLOR
    vWorldColor = worldColor;
  #endif
  #ifdef WORLD_UV2
    vWorldUv2 = worldUv2;
  #endif
`

const FRAGMENT_PARS = `
  precision highp sampler2DArray;
  flat varying highp uint vWorldId;
  #define worldId vWorldId
  varying vec2 vWorldUv;
  #ifdef WORLD_LIGHTMAP
    centroid varying vec2 vWorldLight;
  #endif
  #ifdef WORLD_PAINT
    varying vec4 vWorldPaint;
  #else
    const vec4 vWorldPaint = vec4( 0.0, 0.0, 0.0, 1.0 );
  #endif
  #ifdef WORLD_COLOR
    varying vec4 vWorldColor;
  #else
    const vec4 vWorldColor = vec4( 1.0 );
  #endif
  #ifdef WORLD_UV2
    varying vec2 vWorldUv2;
  #endif
  uniform sampler2DArray worldColorMaps;
  uniform sampler2DArray worldNormalMaps;
  uniform sampler2DArray worldHeightMaps;
  uniform sampler2DArray worldExtraMaps;
  ${WORLD_UNPACK_GLSL}
  ${WORLD_TABLE_GLSL}

  // The surface frame of this fragment, all derivatives taken once before any branch. Axes are the scene's.
  vec3 wN, wT, wB, wWorld, wDx, wDy;
  vec2 wUv1, wUv1x, wUv1y;
  #ifdef WORLD_UV2
    vec2 wUv2, wUv2x, wUv2y;
  #endif
  #ifdef WORLD_BIPLANAR
    vec4 wPlaneUv, wPlaneDx, wPlaneDy;
    vec2 wPlaneWeight;
    ivec4 wPlaneAxes;
  #endif

  float worldLuma( vec3 c ) { return dot( c, vec3( 0.2125, 0.7154, 0.0721 ) ); }
  float worldContrast( float v, vec2 k ) { return clamp( ( ( v - 0.5 ) * k.x + 0.5 ) * k.y, 0.0, 1.0 ); }
  float worldLevels( float o, vec3 l ) {
    return clamp( mix( - l.x, 2.0 - l.z, pow( max( o, 0.0 ), - 1.4427 * log( max( 1e-4, 1.0 - l.y ) ) ) ), 0.0, 1.0 );
  }
  vec3 worldColorize( vec3 a, vec3 t, float amount ) {
    vec3 n = normalize( max( t, vec3( 0.001 ) ) );
    float y = worldLuma( a );
    return clamp( mix( a, n * min( y / worldLuma( n ), 3.0 * y * max( t.r, max( t.g, t.b ) ) ), amount ), 0.0, 1.0 );
  }
  float worldModulate( float f, float mask, float soft ) {
    return smoothstep( max( 0.0, mask - soft ), min( 1.0, mask + soft ), f );
  }
  // Hemi-octahedral, already turned to OpenGL's y.
  vec3 worldDecodeNormal( vec2 rg ) {
    float x = rg.x + rg.y - 1.003922, y = rg.x - rg.y;
    return normalize( vec3( x, - y, 1.0 - abs( x ) - abs( y ) ) );
  }
  // Tangents out of screen derivatives: they match the exporter's, and they are the frame of the baked light direction.
  void worldFrame( vec2 ux, vec2 uy, out vec3 t, out vec3 b ) {
    vec3 px = wDx - wN * dot( wDx, wN ), py = wDy - wN * dot( wDy, wN );
    float winding = ux.x * uy.y - uy.x * ux.y < 0.0 ? - 1.0 : 1.0;
    t = ( px * uy.y - py * ux.y ) * winding;
    float size = dot( t, t );
    if ( size < 1e-30 ) { t = vec3( 0.0 ); b = vec3( 0.0 ); return; }
    t *= inversesqrt( size );
    b = cross( wN, t );
    if ( dot( b, ( py * ux.x - px * uy.x ) * winding ) < 0.0 ) b = - b;
  }
  void worldSurfaceFrame( vec3 normal ) {
    wN = normal;
    wWorld = cameraPosition - vViewPosition * mat3( viewMatrix );
    wDx = dFdx( - vViewPosition ) * mat3( viewMatrix );
    wDy = dFdy( - vViewPosition ) * mat3( viewMatrix );
    wUv1 = vWorldUv; wUv1x = dFdx( vWorldUv ); wUv1y = dFdy( vWorldUv );
    #ifdef WORLD_UV2
      wUv2 = vWorldUv2; wUv2x = dFdx( vWorldUv2 ); wUv2y = dFdy( vWorldUv2 );
    #endif
    worldFrame( wUv1x, wUv1y, wT, wB );
    #ifdef WORLD_BIPLANAR
      // Projection along the two Source axes the surface faces most.
      vec3 a = abs( normal.zxy ), scale = vec3( - 1.0, 1.0, - 1.0 ) * ( ${SOURCE_UNITS} / 64.0 );
      vec3 p = wWorld.zxy * scale, px = wDx.zxy * scale, py = wDy.zxy * scale;
      ivec3 major = a.x > a.y && a.x > a.z ? ivec3( 0, 1, 2 ) : a.y > a.z ? ivec3( 1, 2, 0 ) : ivec3( 2, 0, 1 );
      ivec3 minor = a.x < a.y && a.x < a.z ? ivec3( 0, 1, 2 ) : a.y < a.z ? ivec3( 1, 2, 0 ) : ivec3( 2, 0, 1 );
      ivec3 median = ivec3( 3 ) - minor - major;
      wPlaneAxes = ivec4( major.x == 1 ? major.zy : major.yz, median.x == 1 ? median.zy : median.yz );
      wPlaneUv = vec4( p[ wPlaneAxes.x ], p[ wPlaneAxes.y ], p[ wPlaneAxes.z ], p[ wPlaneAxes.w ] );
      wPlaneDx = vec4( px[ wPlaneAxes.x ], px[ wPlaneAxes.y ], px[ wPlaneAxes.z ], px[ wPlaneAxes.w ] );
      wPlaneDy = vec4( py[ wPlaneAxes.x ], py[ wPlaneAxes.y ], py[ wPlaneAxes.z ], py[ wPlaneAxes.w ] );
      wPlaneWeight = clamp( ( vec2( a[ major.x ], a[ median.x ] ) - 0.5773 ) * 2.3657441, 0.0, 1.0 );
      wPlaneWeight /= max( wPlaneWeight.x + wPlaneWeight.y, 1e-4 );
    #endif
  }

  // The coordinates one texture reads: a UV set through its two rows, or the scale of the projection in the diagonal.
  struct WorldUv { vec2 uv; vec2 dx; vec2 dy; uint set; };
  WorldUv worldUvFrom( vec2 uv, vec2 dx, vec2 dy, uint set, vec3 r0, vec3 r1 ) {
    #ifdef WORLD_BIPLANAR
      if ( set == 0u ) return WorldUv( vec2( r0.x, r1.y ), dx, dy, set );
    #endif
    return WorldUv( vec2( dot( r0.xy, uv ) + r0.z, dot( r1.xy, uv ) + r1.z ), vec2( dot( r0.xy, dx ), dot( r1.xy, dx ) ),
      vec2( dot( r0.xy, dy ), dot( r1.xy, dy ) ), max( set, 1u ) );
  }
  WorldUv worldUvSet( uint set, uvec4 a, uvec4 b ) {
    vec3 r0 = uintBitsToFloat( a.xyz ), r1 = uintBitsToFloat( b.xyz );
    #ifdef WORLD_UV2
      if ( set == 2u ) return worldUvFrom( wUv2, wUv2x, wUv2y, set, r0, r1 );
    #endif
    return worldUvFrom( wUv1, wUv1x, wUv1y, set, r0, r1 );
  }
  vec4 worldRead( sampler2DArray maps, uint ref, uint constant, WorldUv at, vec4 missing ) {
    #ifdef WORLD_BIPLANAR
      if ( at.set == 0u ) {
        vec4 value = worldFetch( maps, ref, constant, wPlaneUv.xy * at.uv, wPlaneDx.xy * at.uv, wPlaneDy.xy * at.uv, missing ) * wPlaneWeight.x;
        if ( wPlaneWeight.y > 0.0 ) value += worldFetch( maps, ref, constant, wPlaneUv.zw * at.uv, wPlaneDx.zw * at.uv, wPlaneDy.zw * at.uv, missing ) * wPlaneWeight.y;
        return value;
      }
    #endif
    return worldFetch( maps, ref, constant, at.uv, at.dx, at.dy, missing );
  }
  #ifdef WORLD_BIPLANAR
    vec3 worldPlaneOffset( sampler2DArray maps, uint ref, uint constant, vec2 uv, vec2 dx, vec2 dy, ivec2 axes, float weight ) {
      vec3 n = worldDecodeNormal( worldFetch( maps, ref, constant, uv, dx, dy, vec4( 0.501961 ) ).rg ) * weight;
      // Source axes: u runs along -x or +y, v along +z or -y.
      vec3 u = axes.x == 1 ? vec3( 0.0, 1.0, 0.0 ) : vec3( - 1.0, 0.0, 0.0 );
      vec3 v = axes.y == 1 ? vec3( 0.0, - 1.0, 0.0 ) : vec3( 0.0, 0.0, 1.0 );
      return u * n.x - v * n.y;
    }
  #endif
  // A layer's normal in the UV1 frame. rg is what its texture read gave.
  vec3 worldTangentNormal( sampler2DArray maps, uint ref, uint constant, WorldUv at, vec2 rg, vec2 spin, float contrast ) {
    vec3 n;
    #ifdef WORLD_BIPLANAR
      if ( at.set == 0u ) {
        vec3 offset = worldPlaneOffset( maps, ref, constant, wPlaneUv.xy * at.uv, wPlaneDx.xy * at.uv, wPlaneDy.xy * at.uv, wPlaneAxes.xy, wPlaneWeight.x );
        if ( wPlaneWeight.y > 0.0 ) offset += worldPlaneOffset( maps, ref, constant, wPlaneUv.zw * at.uv, wPlaneDx.zw * at.uv, wPlaneDy.zw * at.uv, wPlaneAxes.zw, wPlaneWeight.y );
        vec3 world = normalize( offset.yzx + wN );
        n = vec3( dot( world, wT ), dot( world, wB ), dot( world, wN ) );
      } else
    #endif
    {
      n = worldDecodeNormal( rg );
      // The transpose of the rotation, because the decode turned y.
      n.xy = vec2( dot( spin, n.xy ), dot( vec2( - spin.y, spin.x ), n.xy ) );
      #ifdef WORLD_UV2
        if ( at.set == 2u ) {
          vec3 t, b;
          worldFrame( wUv2x, wUv2y, t, b );
          vec3 world = t * n.x + b * n.y + wN * n.z;
          n = vec3( dot( world, wT ), dot( world, wB ), n.z );
        }
      #endif
    }
    return normalize( mix( vec3( 0.0, 0.0, 1.0 ), n, contrast ) );
  }

  struct WorldSurface { vec3 albedo; float ao; float roughness; float metal; vec3 normal; float opacity; vec3 glow; };

  #ifdef WORLD_FAMILY_E
    struct WorldLayer { vec3 albedo; float ao; vec4 height; float tintMask; float roughness; vec3 normal; float opacity; };
    // The parts of an upper layer's blend that its border, bevel and the layer above it need (VRF OldBlend_t).
    struct WorldBlend { float weight; float below; float belowScale; float belowOffset; float belowZero; float belowHeight; float aboveDelta; float aboveScale;
      float aboveOffset; float aboveZero; float softness; float maskHeight; };

    WorldUv worldLayerUv( int layer, uint kind ) {
      int row = worldLayerRow( layer );
      return worldUvSet( worldLayerUvSet( kind ), worldRow( row + 2 ), worldRow( row + 3 ) );
    }
    vec4 worldLayerHeight( uvec4 info, WorldUv at ) {
      return worldRead( worldHeightMaps, info.x, info.y, at, vec4( 0.5, 1.0, 1.0, 0.0 ) );
    }
    // Everything of a layer but its height, which the blend reads first.
    WorldLayer worldLayer( int layer, uvec4 info, WorldUv at, vec4 height, vec3 objectTint, float modelTint ) {
      int row = worldLayerRow( layer );
      uvec4 refs = worldRow( row ), levels = worldRow( row + 7 );
      uint kind = info.z;
      vec4 color = worldRead( worldColorMaps, refs.x, refs.y, at, vec4( 0.5, 0.5, 0.5, 1.0 ) );
      vec4 packedNormal = worldRead( worldNormalMaps, refs.z, refs.w, at, vec4( 0.501961, 0.501961, 1.0, 1.0 ) );
      WorldLayer result;
      result.height = height;
      result.height.a = ( kind & WL_METAL ) != 0u ? height.a : 0.0;
      result.tintMask = worldContrast( height.g, unpackHalf2x16( levels.x ) );
      result.roughness = worldContrast( packedNormal.b, unpackHalf2x16( levels.y ) );
      vec2 aoLow = unpackHalf2x16( levels.z ), aoHigh = unpackHalf2x16( levels.w );
      #ifdef WORLD_MASKED
        result.opacity = color.a;
        result.ao = worldLevels( height.b, vec3( aoLow, aoHigh.x ) );
      #else
        result.opacity = 1.0;
        result.ao = worldLevels( color.a, vec3( aoLow, aoHigh.x ) );
      #endif
      vec3 albedo = color.rgb;
      if ( ( kind & ( WL_ADJUST | WL_COLOR_ADJUST ) ) != 0u ) {
        uvec4 a = worldRow( row + 4 ), b = worldRow( row + 5 ), c = worldRow( row + 6 );
        vec3 corrected = ( kind & WL_ADJUST ) != 0u ? worldColorMatrix( a, b.xy, albedo ) : albedo;
        vec3 tinted = ( kind & WL_COLOR_ADJUST ) != 0u ? worldColorMatrix( uvec4( b.zw, c.xy ), c.zw, albedo ) : albedo;
        albedo = max( mix( corrected, tinted, result.tintMask ), vec3( 0.0 ) );
      }
      if ( ( kind & WL_MODEL_TINT ) != 0u && modelTint > 0.0 ) albedo = worldColorize( albedo, objectTint, modelTint * result.tintMask );
      result.albedo = albedo;
      result.normal = worldTangentNormal( worldNormalMaps, refs.z, refs.w, at, packedNormal.rg, unpackHalf2x16( worldRow( row + 2 ).w ), aoHigh.y );
      #ifdef WORLD_LAYER_DETAIL
        if ( ( kind & WL_DETAIL ) != 0u ) {
          int from = worldDetailRow( layer );
          uvec4 head = worldRow( from ), first = worldRow( from + 1 );
          WorldUv detailAt = worldUvSet( head.z, first, worldRow( from + 2 ) );
          vec2 rg = detailAt.set == 0u ? vec2( 0.5 ) : worldRead( worldExtraMaps, head.x, head.y, detailAt, vec4( 0.501961 ) ).rg;
          vec3 detail = worldTangentNormal( worldExtraMaps, head.x, head.y, detailAt, rg, unpackHalf2x16( head.w ), unpackHalf2x16( first.w ).x );
          result.normal = normalize( result.normal + detail - vec3( 0.0, 0.0, 1.0 ) );
        }
      #endif
      return result;
    }
    // Seams widen with distance, or they harden into jagged edges on the small height mips.
    float worldRangeSoftness( uvec4 info, WorldUv at, float change, float strength ) {
      vec2 size = exp2( unpackHalf2x16( info.w ) );
      vec2 dx = at.dx * size, dy = at.dy * size;
      #ifdef WORLD_BIPLANAR
        if ( at.set == 0u ) { dx = wPlaneDx.xy * at.uv * size; dy = wPlaneDy.xy * at.uv * size; }
      #endif
      float lod = max( 0.0, 0.5 * log2( max( max( dot( dx, dx ), dot( dy, dy ) ), 1e-12 ) ) );
      return lod * lod * ( 0.0125 + change ) * 0.02 * strength;
    }
    float worldScaleDifference( float scale, float softness ) { float d = scale - softness; return d == 0.0 ? 1e-4 : d; }
    float worldPaintOffset( float belowZero, float belowScale, float aboveZero, float aboveScale, float softness, float paint ) {
      return mix( - belowZero * belowScale - ( 1.0 - aboveZero ) * aboveScale - softness, ( 1.0 - belowZero ) * belowScale + aboveZero * aboveScale, paint );
    }
    WorldBlend worldBlend2( vec2 height, vec2 scale, vec2 zero, float paint, float softBelow, float soft, float maskWithHeight ) {
      WorldBlend b;
      float scaleBelow = scale.x + softBelow, scaleAbove = scale.y + soft;
      b.aboveScale = worldScaleDifference( scale.y, soft );
      b.belowHeight = ( height.x - zero.x ) * scaleBelow;
      b.aboveOffset = worldPaintOffset( zero.x, scaleBelow, zero.y, scaleAbove, soft, paint );
      float above = ( height.y - zero.y ) * b.aboveScale + b.aboveOffset;
      vec2 w = max( vec2( b.belowHeight, above ) - max( b.belowHeight, above ) + soft, 0.0 );
      b.maskHeight = mix( 0.5, height.y, maskWithHeight );
      b.weight = clamp( w.y / ( w.x + 1e-4 + w.y ) * b.maskHeight * 2.0, 0.0, 1.0 );
      b.below = height.x - zero.x; b.belowScale = scaleBelow; b.belowOffset = 0.0; b.belowZero = zero.x;
      b.aboveDelta = height.y - zero.y; b.aboveZero = zero.y; b.softness = soft;
      return b;
    }
    #ifdef WORLD_LAYER3
      // Layers 1 and 2 count as one layer below, mixed by layer 2's weight.
      WorldBlend worldBlend3( WorldBlend lower, float height, float scale, float zero, float paint, float soft, float maskWithHeight ) {
        WorldBlend b;
        b.aboveScale = worldScaleDifference( scale, soft );
        b.aboveOffset = worldPaintOffset( lower.belowZero, lower.belowScale, zero, scale + soft, soft, paint );
        float above = ( height - zero ) * b.aboveScale + b.aboveOffset;
        float height1 = lower.belowHeight, height2 = lower.aboveDelta * lower.aboveScale;
        float under = lower.weight > 0.05 ? mix( height1, height2, lower.weight ) : height1;
        vec3 w = max( vec3( height1, height2 + lower.aboveOffset, above ) - max( under, above ) + soft, 0.0 );
        b.maskHeight = mix( 0.5, height, maskWithHeight );
        b.weight = clamp( w.z / ( w.x + 1e-4 + w.y + w.z ) * b.maskHeight * 2.0, 0.0, 1.0 );
        b.below = mix( lower.below, lower.aboveDelta, lower.weight ); b.belowScale = mix( lower.belowScale, lower.aboveScale, lower.weight );
        b.belowOffset = lower.weight > 0.05 ? mix( 0.0, lower.aboveOffset, lower.weight ) : 0.0; b.belowZero = lower.belowZero; b.belowHeight = under;
        b.aboveDelta = height - zero; b.aboveZero = zero; b.softness = soft;
        return b;
      }
    #endif
    float worldPaintEdge( float paint ) { return clamp( paint * 10.0, 0.0, 1.0 ) * clamp( ( 1.0 - paint ) * 10.0, 0.0, 1.0 ); }
    #ifdef WORLD_BORDER
      float worldBorderAmount( WorldBlend b, float paint, float spread, float offset, float softness ) {
        float edge = worldPaintEdge( paint );
        float below = b.below * ( b.belowScale + softness ) + b.belowOffset;
        float above = b.aboveDelta * ( b.aboveScale - softness ) + b.aboveOffset - softness;
        float aboveGrown = above + ( spread + offset ) * edge, belowGrown = below + ( spread - offset ) * edge, shift = b.softness + softness;
        vec2 over = max( vec2( 0.0 ), vec2( below, aboveGrown ) - ( max( below, aboveGrown ) - shift ) );
        vec2 under = max( vec2( 0.0 ), vec2( belowGrown, above ) - ( max( belowGrown, above ) - shift ) );
        return over.y / ( over.x + 0.001 + over.y ) * ( under.x + 0.001 ) / ( under.x + 0.001 + under.y );
      }
      void worldBorder( int row, uint kind, WorldBlend b, float paint, float tintMask, inout vec3 lower, inout vec3 upper, inout float lowerRough, inout float upperRough ) {
        uvec4 a = worldRow( row + 2 );
        vec2 size = unpackHalf2x16( a.x ), place = unpackHalf2x16( a.y ), tintLow = unpackHalf2x16( a.z ), tintHigh = unpackHalf2x16( a.w );
        vec2 sides = clamp( vec2( tintHigh.y, unpackHalf2x16( worldRow( row + 3 ).x ).x ) * b.maskHeight * 2.0, 0.0, 1.0 ) * worldBorderAmount( b, paint, size.x, place.x, size.y );
        float mask = ( kind & WU_MASKED ) != 0u ? tintMask : 1.0;
        vec3 tint = vec3( tintLow, tintHigh.x );
        uint mode = worldBorderMode( kind );
        vec2 weights = sides * mask;
        if ( mode == 3u ) {
          lower = mix( lower, worldColorize( lower, tint, mask ), sides.x );
          upper = mix( upper, worldColorize( upper, tint, mask ), sides.y );
        } else if ( mode == 1u ) {
          lower = mix( lower, tint, weights.x );
          upper = mix( upper, tint, weights.y );
        } else {
          if ( mode == 2u ) tint *= 2.0;
          lower *= mix( vec3( 1.0 ), tint, weights.x );
          upper *= mix( vec3( 1.0 ), tint, weights.y );
        }
        if ( ( kind & WU_ROUGHNESS ) != 0u ) { lowerRough = mix( lowerRough, place.y, weights.x ); upperRough = mix( upperRough, place.y, weights.y ); }
      }
    #endif
    #ifdef WORLD_BEVEL
      // The rounded edge is a height ramp along the normal. x is the ramp, whose screen slope the caller takes outside
      // every branch, y how much of the slope shows.
      vec2 worldBevelRamp( int row, WorldBlend b, float paint ) {
        uvec4 a = worldRow( row + 3 );
        float spread = unpackHalf2x16( a.x ).y;
        vec2 soft = unpackHalf2x16( a.y ), shape = unpackHalf2x16( a.z ), sides = unpackHalf2x16( a.w );
        if ( shape.x == 0.0 || sides == vec2( 0.0 ) ) return vec2( 0.0 );
        float below = b.below * ( b.belowScale + soft.x ) + b.belowOffset;
        float above = b.aboveDelta * ( b.aboveScale - soft.x ) + b.aboveOffset + spread;
        vec2 overlap = max( vec2( 0.0 ), vec2( below, above ) - ( max( below, above ) - ( b.softness + soft.x ) ) );
        float share = overlap.y / ( overlap.x + 0.001 + overlap.y ), curve = max( 0.2, shape.y * 2.0 );
        float rise = pow( smoothstep( 0.0, 0.5, share ), curve ), fall = pow( 1.0 - smoothstep( 0.5, 1.0, share ), curve );
        return vec2( ( rise + 1.0 - fall ) * shape.x, rise * fall * smoothstep( 0.0, max( soft.x, 1e-4 ), paint ) * worldPaintEdge( paint ) *
          mix( 1.0, sides.x, b.weight ) * mix( sides.y, 1.0, b.weight ) );
      }
      // The ramp is in Source units.
      vec3 worldBevelNormal( vec3 n, float rampX, float rampY, float amount ) {
        if ( amount <= 0.0 ) return n;
        vec3 slope = cross( wDy * ${SOURCE_UNITS} + wN * rampY, wDx * ${SOURCE_UNITS} + wN * rampX );
        float size = dot( slope, slope );
        if ( size <= 0.0 ) return n;
        slope *= inversesqrt( size );
        if ( dot( slope, wN ) < 0.0 ) slope = - slope;
        vec3 bevel = normalize( mix( wN, slope, amount ) );
        return normalize( n + vec3( dot( bevel, wT ), dot( bevel, wB ), dot( bevel, wN ) ) - vec3( 0.0, 0.0, 1.0 ) );
      }
    #endif
    #ifdef WORLD_FACING
      float worldFacing( int row, vec3 layerNormal ) {
        uvec4 a = worldRow( row + 4 );
        vec2 xy = unpackHalf2x16( a.x ), zs = unpackHalf2x16( a.y ), ns = unpackHalf2x16( a.z );
        vec3 dir = normalize( vec3( xy, zs.x == 0.0 ? 0.0001 : zs.x ) ).yzx;
        vec3 world = wT * layerNormal.x + wB * layerNormal.y + wN * layerNormal.z;
        return clamp( ( dot( dir, mix( wN, world, ns.x ) ) - 1.0 + zs.y * 2.0 ) / ( ns.y * 2.0 ) + 0.5, 0.0, 1.0 );
      }
    #endif
    void worldComposite( int row, WorldLayer upper, float weight, float gate, inout WorldSurface s ) {
      uvec4 a = worldRow( row ), b = worldRow( row + 1 );
      vec2 color = unpackHalf2x16( a.z ), normal = unpackHalf2x16( a.w ), ao = unpackHalf2x16( b.x ), rough = unpackHalf2x16( b.y ), metal = unpackHalf2x16( b.z );
      vec3 folded = normalize( s.normal + upper.normal - vec3( 0.0, 0.0, 1.0 ) );
      s.normal = mix( mix( s.normal, folded, weight * normal.x ), upper.normal, weight * normal.y * gate );
      vec3 overlaid = s.albedo;
      if ( color.x > 0.0 ) overlaid *= mix( vec3( 1.0 ), worldLinearToSrgb( clamp( upper.albedo, 0.0, 1.0 ) ) * 2.0, weight * color.x );
      s.albedo = mix( overlaid, upper.albedo, weight * color.y );
      s.ao = mix( s.ao * mix( 1.0, upper.ao, weight * ao.x ), upper.ao, weight * ao.y );
      s.roughness = mix( s.roughness * ( 1.0 + ( upper.roughness - s.roughness ) * 2.0 * weight * rough.x ), upper.roughness, weight * rough.y );
      s.metal = mix( s.metal * mix( 1.0, upper.height.a * 2.0, weight * metal.x ), upper.height.a, weight * metal.y );
    }

    WorldSurface worldSurface() {
      uvec4 base = worldRow( 0 ), tints = worldRow( 1 ), object = worldRow( 2 );
      uint flags = base.x;
      vec3 objectTint = vec3( unpackHalf2x16( object.x ), unpackHalf2x16( object.y ).x );
      float modelTint = unpackHalf2x16( base.z ).y * ( 1.0 - min( objectTint.r, min( objectTint.g, objectTint.b ) ) );
      uvec4 info1 = worldRow( worldLayerRow( 0 ) + 1 );
      WorldUv at1 = worldLayerUv( 0, info1.z );
      vec4 height1 = worldLayerHeight( info1, at1 );
      WorldLayer layer1 = worldLayer( 0, info1, at1, height1, objectTint, modelTint );
      WorldSurface s = WorldSurface( layer1.albedo, layer1.ao, layer1.roughness, layer1.height.a, layer1.normal, layer1.opacity, vec3( 0.0 ) );
      float share1 = 1.0, share2 = 0.0, share3 = 0.0;
      vec3 masks = vec3( layer1.tintMask, 0.0, 0.0 );
      uvec3 modes = uvec3( worldLayerVertexColor( info1.z ), 0u, 0u );
      #ifdef WORLD_PAINT
        vec2 paint = clamp( vWorldPaint.xy * 1.1 - 0.05, 0.0, 1.0 );
        if ( ( flags & WF_BLEND ) == 0u ) paint = vec2( 0.0 );
        #ifdef WORLD_LAYER3
          if ( ( flags & WF_LAYER3 ) == 0u ) paint.y = 0.0;
        #else
          paint.y = 0.0;
        #endif
        vec2 scale1 = unpackHalf2x16( worldRow( worldLayerRow( 0 ) + 3 ).w );
        // The change of layer 1's height across the pixel stands in for every layer's: derivatives cannot be taken
        // inside the branches below, and this term only matters far away.
        float change = fwidth( height1.r );
        WorldBlend blend2;
        float range1 = 0.0, range2 = 0.0, paint2 = paint.x, applied2 = 0.0, tintMask2 = layer1.tintMask, strength = unpackHalf2x16( tints.z ).x;
        vec3 paintShares = normalize( vec3( clamp( 1.0 - paint.x - paint.y, 0.0, 1.0 ), paint ) );
        uvec4 info2 = uvec4( 0u );
        vec4 height2 = vec4( 0.0 );
        vec2 bevel2 = vec2( 0.0 );
        bool painted = paint.x > 0.0 || paint.y > 0.0;
        if ( painted ) {
          info2 = worldRow( worldLayerRow( 1 ) + 1 );
          WorldUv at2 = worldLayerUv( 1, info2.z );
          height2 = worldLayerHeight( info2, at2 );
          vec2 scale2 = unpackHalf2x16( worldRow( worldLayerRow( 1 ) + 3 ).w );
          int row = worldUpperRow( 0 );
          uvec4 effect = worldRow( row );
          vec2 soft2 = unpackHalf2x16( effect.y );
          #ifdef WORLD_FACING
            if ( ( effect.x & WU_FACING ) != 0u ) paint2 *= worldFacing( row, layer1.normal );
          #endif
          range1 = worldRangeSoftness( info1, at1, change * scale1.y, strength ) * paintShares.x;
          range2 = worldRangeSoftness( info2, at2, change * scale2.y, strength ) * paintShares.y;
          float softness = max( min( vWorldPaint.w + soft2.x, 1.0 ), 1e-4 );
          blend2 = worldBlend2( vec2( height1.r, height2.r ), vec2( scale1.y, scale2.y ), vec2( scale1.x, scale2.x ) + vec2( range1, range1 + range2 ) * 0.5,
            paint2, softness + range1, softness + 2.0 * range1 + range2, soft2.y );
          applied2 = blend2.weight > 0.05 ? blend2.weight : 0.0;
          #ifdef WORLD_BEVEL
            if ( ( effect.x & WU_BEVEL ) != 0u ) bevel2 = worldBevelRamp( row, blend2, paint2 );
          #endif
        }
        #ifdef WORLD_BEVEL
          vec2 slope2 = vec2( dFdx( bevel2.x ), dFdy( bevel2.x ) );
        #endif
        if ( painted ) {
          int row = worldUpperRow( 0 );
          uint kind = worldRow( row ).x;
          vec2 maskLevels = unpackHalf2x16( worldRow( worldLayerRow( 1 ) + 7 ).x );
          masks.y = worldContrast( height2.g, maskLevels );
          modes.y = worldLayerVertexColor( info2.z );
          tintMask2 = mix( layer1.tintMask, masks.y, blend2.weight );
          WorldLayer layer2 = WorldLayer( s.albedo, s.ao, height2, masks.y, s.roughness, vec3( 0.0, 0.0, 1.0 ), 1.0 );
          if ( applied2 > 0.0 ) layer2 = worldLayer( 1, info2, worldLayerUv( 1, info2.z ), height2, objectTint, modelTint );
          #ifdef WORLD_BORDER
            if ( ( kind & WU_BORDER ) != 0u ) worldBorder( row, kind, blend2, paint2, tintMask2, s.albedo, layer2.albedo, s.roughness, layer2.roughness );
          #endif
          #ifdef WORLD_BEVEL
            s.normal = worldBevelNormal( s.normal, slope2.x, slope2.y, bevel2.y );
          #endif
          float gate = clamp( blend2.aboveDelta * blend2.aboveScale + blend2.aboveOffset + blend2.aboveZero - blend2.belowHeight, 0.0, 1.0 );
          if ( applied2 > 0.0 ) worldComposite( row, layer2, applied2, gate, s );
          share2 = blend2.weight;
        }
        #ifdef WORLD_LAYER3
          WorldBlend blend3;
          float paint3 = paint.y, applied3 = 0.0;
          uvec4 info3 = uvec4( 0u );
          vec4 height3 = vec4( 0.0 );
          vec2 bevel3 = vec2( 0.0 );
          if ( paint.y > 0.0 ) {
            info3 = worldRow( worldLayerRow( 2 ) + 1 );
            WorldUv at3 = worldLayerUv( 2, info3.z );
            height3 = worldLayerHeight( info3, at3 );
            vec2 scale3 = unpackHalf2x16( worldRow( worldLayerRow( 2 ) + 3 ).w );
            int row = worldUpperRow( 1 );
            uvec4 effect = worldRow( row );
            vec2 soft3 = unpackHalf2x16( effect.y );
            #ifdef WORLD_FACING
              if ( ( effect.x & WU_FACING ) != 0u ) paint3 *= worldFacing( row, s.normal );
            #endif
            float range3 = worldRangeSoftness( info3, at3, change * scale3.y, strength ) * paintShares.z, ranges = range1 + range2 + range3;
            blend3 = worldBlend3( blend2, height3.r, scale3.y, scale3.x + ranges * 0.5, paint3, max( min( vWorldPaint.w + soft3.x, 1.0 ), 1e-4 ) + ranges, soft3.y );
            applied3 = blend3.weight > 0.05 ? blend3.weight : 0.0;
            #ifdef WORLD_BEVEL
              if ( ( effect.x & WU_BEVEL ) != 0u ) bevel3 = worldBevelRamp( row, blend3, paint3 );
            #endif
          }
          #ifdef WORLD_BEVEL
            vec2 slope3 = vec2( dFdx( bevel3.x ), dFdy( bevel3.x ) );
          #endif
          if ( paint.y > 0.0 ) {
            int row = worldUpperRow( 1 );
            uint kind = worldRow( row ).x;
            masks.z = worldContrast( height3.g, unpackHalf2x16( worldRow( worldLayerRow( 2 ) + 7 ).x ) );
            modes.z = worldLayerVertexColor( info3.z );
            WorldLayer layer3 = WorldLayer( s.albedo, s.ao, height3, masks.z, s.roughness, vec3( 0.0, 0.0, 1.0 ), 1.0 );
            if ( applied3 > 0.0 ) layer3 = worldLayer( 2, info3, worldLayerUv( 2, info3.z ), height3, objectTint, modelTint );
            #ifdef WORLD_BORDER
              if ( ( kind & WU_BORDER ) != 0u ) worldBorder( row, kind, blend3, paint3, mix( tintMask2, masks.z, blend3.weight ), s.albedo, layer3.albedo, s.roughness, layer3.roughness );
            #endif
            #ifdef WORLD_BEVEL
              s.normal = worldBevelNormal( s.normal, slope3.x, slope3.y, bevel3.y );
            #endif
            float gate = clamp( blend3.aboveDelta * blend3.aboveScale + blend3.aboveOffset + blend3.aboveZero - blend3.belowHeight, 0.0, 1.0 );
            if ( applied3 > 0.0 ) worldComposite( row, layer3, applied3, gate, s );
            share3 = blend3.weight;
          }
        #endif
        share2 *= 1.0 - share3;
        share1 = clamp( 1.0 - share2 - share3, 0.0, 1.0 );
      #endif
      vec3 shares = vec3( share1, share2, share3 );
      #ifdef WORLD_OVERLAY
        if ( ( flags & WF_OVERLAY ) != 0u ) {
          uvec4 head = worldRow( WORLD_OVERLAY_ROW ), a = worldRow( WORLD_OVERLAY_ROW + 1 ), b = worldRow( WORLD_OVERLAY_ROW + 2 );
          uint mode = ( head.z >> 2 ) & 7u, mask = ( head.z >> 5 ) & 7u;
          vec3 used = vec3( mode == 0u || mode == 1u, mode == 0u || mode == 2u, mode == 0u || mode == 3u );
          vec3 gated = mix( vec3( 1.0 ), masks, vec3( mask == 0u || mask == 1u, mask == 0u || mask == 2u, mask == 0u || mask == 3u ) );
          float amount = dot( shares, used * gated );
          vec3 o = worldRead( worldExtraMaps, head.x, head.y, worldUvSet( head.z & 3u, a, b ), vec4( 0.5 ) ).rgb * 2.0 - 1.0;
          vec2 k = unpackHalf2x16( head.w );
          vec3 f = max( vec3( 0.0 ), 1.0 + ( 1.0 - pow( max( 1.0 - max( vec3( 0.0 ), o ), vec3( 1e-5 ) ), vec3( k.y ) ) ) * k.y +
            ( pow( max( 1.0 + min( vec3( 0.0 ), o ), vec3( 1e-5 ) ), vec3( k.x ) ) - 1.0 ) * k.x );
          s.albedo *= mix( vec3( 1.0 ), f, amount );
        }
      #endif
      vec3 vertexColor = vec3( unpackHalf2x16( tints.x ), unpackHalf2x16( tints.y ).x ) * mix( vec3( 1.0 ), vWorldColor.rgb, vWorldColor.a );
      if ( ( flags & WF_BLEND ) == 0u ) s.albedo *= mix( vec3( 1.0 ), vertexColor, layer1.tintMask );
      else {
        vec3 always = vec3( notEqual( modes, uvec3( 0u ) ) ), enabled = vec3( notEqual( modes, uvec3( 2u ) ) );
        float m = clamp( dot( always + masks, shares ), 0.0, 1.0 ) * dot( enabled.xy, shares.xy ) + enabled.z * shares.z;
        s.albedo *= mix( vec3( 1.0 ), vertexColor, clamp( m, 0.0, 1.0 ) );
      }
      return s;
    }
  #else
    WorldUv worldThrough( WorldUv from, vec3 r0, vec3 r1 ) {
      return WorldUv( vec2( dot( r0.xy, from.uv ) + r0.z, dot( r1.xy, from.uv ) + r1.z ), vec2( dot( r0.xy, from.dx ), dot( r1.xy, from.dx ) ),
        vec2( dot( r0.xy, from.dy ), dot( r1.xy, from.dy ) ), from.set );
    }
    WorldUv worldThrough( WorldUv from, uvec4 a, uvec4 b ) { return worldThrough( from, uintBitsToFloat( a.xyz ), uintBitsToFloat( b.xyz ) ); }
    WorldUv worldNormalUv( int layer, uint kind, WorldUv at ) {
      if ( ( kind & WL_NORMAL_XFORM ) == 0u ) return at;
      uvec4 a = worldRow( worldLayerRow( layer ) + 5 ), b = worldRow( worldLayerRow( layer ) + 6 );
      return worldThrough( at, uintBitsToFloat( uvec3( a.zw, b.x ) ), uintBitsToFloat( b.yzw ) );
    }
    WorldUv worldPlainUv( bool second ) {
      #ifdef WORLD_UV2
        if ( second ) return WorldUv( wUv2, wUv2x, wUv2y, 2u );
      #endif
      return WorldUv( wUv1, wUv1x, wUv1y, 1u );
    }
    // GLSL's ?: does not take structures.
    WorldUv worldEitherUv( bool second, WorldUv first ) {
      WorldUv uv = first;
      if ( second ) uv = worldPlainUv( true );
      return uv;
    }
    float worldBevelBlend = 0.0;
    vec3 worldThroughColor = vec3( 0.0 );

    WorldSurface worldSurface() {
      uvec4 base = worldRow( 0 ), tints = worldRow( 1 ), object = worldRow( 2 );
      uint flags = base.x;
      vec2 strengths = unpackHalf2x16( base.w ), rest = unpackHalf2x16( tints.y );
      int row1 = worldLayerRow( 0 );
      uvec4 refs1 = worldRow( row1 ), info1 = worldRow( row1 + 1 );
      WorldUv at1 = worldUvSet( worldLayerUvSet( info1.z ), worldRow( row1 + 2 ), worldRow( row1 + 3 ) );
      #ifdef WORLD_CLAMP
        at1.uv = worldClamp( flags, at1.uv, at1.dx, at1.dy );
      #endif
      vec4 color = worldRead( worldColorMaps, refs1.x, refs1.y, at1, vec4( 0.5, 0.5, 0.5, 1.0 ) );
      vec4 packedNormal = worldRead( worldNormalMaps, refs1.z, refs1.w, worldNormalUv( 0, info1.z, at1 ), vec4( 0.501961, 0.501961, 1.0, 1.0 ) );
      WorldUv aoAt = worldEitherUv( ( flags & WF_AO_UV2 ) != 0u, at1 );
      if ( ( flags & WF_AO_XFORM ) != 0u ) aoAt = worldThrough( worldPlainUv( false ), worldRow( WORLD_GENERIC_MORE ), worldRow( WORLD_GENERIC_MORE + 1 ) );
      vec4 height1 = worldRead( worldHeightMaps, info1.x, info1.y, aoAt, vec4( 1.0 ) );
      float ao = height1.r, tintMask = height1.g, factor = 0.0, colorAlpha = color.a;
      #ifdef WORLD_UV2
        if ( ( flags & WF_MASK_UV2 ) != 0u && ( flags & WF_AO_UV2 ) == 0u ) tintMask = worldRead( worldHeightMaps, info1.x, info1.y, worldPlainUv( true ), vec4( 1.0 ) ).g;
      #endif
      #ifdef WORLD_PAINT
        if ( ( flags & WF_BLEND ) != 0u ) {
          uvec4 head = worldRow( WORLD_GENERIC_ROW ), r0 = worldRow( WORLD_GENERIC_ROW + 1 ), r1 = worldRow( WORLD_GENERIC_ROW + 2 ), more = worldRow( WORLD_GENERIC_ROW + 3 );
          color.rgb *= vec3( unpackHalf2x16( worldRow( WORLD_GENERIC_MORE ).w ), unpackHalf2x16( worldRow( WORLD_GENERIC_MORE + 1 ).w ).x );
          uint fancy = tints.w;
          float softness = unpackHalf2x16( tints.z ).y, mask = 0.0;
          factor = vWorldPaint.r;
          if ( fancy > 0u || ( flags & WF_TWOWAY ) != 0u ) {
            vec4 mod = worldRead( worldExtraMaps, head.x, head.y, worldThrough( at1, r0, r1 ), vec4( 0.5 ) );
            mask = fancy == 3u ? mod.a : mod.g;
            if ( ( flags & WF_TWOWAY ) != 0u ) factor = worldModulate( vWorldPaint.r, mod.r, max( vWorldPaint.a, 0.1 ) );
            else factor = worldModulate( vWorldPaint.r, mask, fancy == 1u ? mod.r : softness );
          }
          #ifdef WORLD_BORDER
            if ( ( flags & WF_BORDER ) != 0u ) {
              vec2 place = unpackHalf2x16( head.z ), first = unpackHalf2x16( head.w );
              float edge = worldModulate( clamp( vWorldPaint.r + place.x, 0.0, 1.0 ), mask, place.y );
              color.rgb *= mix( vec3( 1.0 ), vec3( first.y, unpackHalf2x16( r0.w ) ), ( 1.0 - abs( edge * 2.0 - 1.0 ) ) * first.x );
            }
          #endif
          #ifdef WORLD_BEVEL
            if ( ( flags & WF_BEVEL ) != 0u ) worldBevelBlend = worldModulate( vWorldPaint.r, mask, unpackHalf2x16( more.x ).y );
          #endif
          if ( factor > 0.0 ) {
            int row2 = worldLayerRow( 1 );
            uvec4 refs2 = worldRow( row2 ), info2 = worldRow( row2 + 1 );
            WorldUv at2 = worldThrough( at1, worldRow( row2 + 2 ), worldRow( row2 + 3 ) );
            vec4 color2 = worldRead( worldColorMaps, refs2.x, refs2.y, at2, vec4( 0.5, 0.5, 0.5, 1.0 ) );
            vec4 normal2 = worldRead( worldNormalMaps, refs2.z, refs2.w, worldNormalUv( 1, info2.z, at2 ), vec4( 0.501961, 0.501961, 1.0, 1.0 ) );
            vec4 height2 = worldRead( worldHeightMaps, info2.x, info2.y, at2, vec4( 1.0 ) );
            color2.rgb *= vec3( unpackHalf2x16( r1.w ), unpackHalf2x16( more.x ).x );
            color = mix( color, color2, factor );
            packedNormal = mix( packedNormal, normal2, factor );
            // The two-way blend keeps both layers' tint masks in one texture, red and green.
            if ( ( flags & WF_TWOWAY ) != 0u ) tintMask = mix( height2.r, height2.g, factor );
            else { ao = mix( ao, height2.r, factor ); tintMask = mix( tintMask, height2.g, factor ); }
          }
        }
      #endif
      vec3 normal = worldDecodeNormal( packedNormal.rg );
      vec3 albedo = color.rgb;
      #ifdef WORLD_TWOWAY
        if ( ( flags & WF_TWOWAY ) != 0u ) { ao = ( flags & WF_AO_FROM_ALPHA ) != 0u ? color.a : 1.0; if ( factor <= 0.0 ) tintMask = height1.r; }
      #endif
      if ( ( flags & WF_VERTEXLIT ) != 0u && strengths.y > 0.0 ) ao = min( mix( 1.0, 2.0 * ao, strengths.y ), 1.0 );
      normal = normalize( mix( vec3( 0.0, 0.0, 1.0 ), normal, strengths.x ) );
      #ifdef WORLD_DETAIL
        int details = int( worldRow( WORLD_GENERIC_ROW + 3 ).z );
        for ( int i = 0; i < 2; i ++ ) {
          if ( i >= details ) break;
          int from = WORLD_GENERIC_ROW + 4 + i * 4;
          uvec4 head = worldRow( from ), a = worldRow( from + 1 ), b = worldRow( from + 2 ), refs = worldRow( from + 3 );
          vec2 amounts = unpackHalf2x16( head.w ), last = unpackHalf2x16( b.w );
          WorldUv at = worldThrough( at1, a, b );
          if ( ( head.z & 8u ) != 0u ) at = worldThrough( worldPlainUv( true ), a, b );
          uint mode = head.z & 7u;
          vec4 texel = worldRead( worldExtraMaps, head.x, head.y, at, vec4( 0.5 ) );
          // The mask defaults to white.
          float amount = amounts.x * max( worldRead( worldExtraMaps, refs.x, refs.y, worldEitherUv( ( head.z & 16u ) != 0u, at1 ), vec4( 1.0 ) ).r, amounts.y );
          vec3 tint = vec3( unpackHalf2x16( a.w ), last.x );
          // Two mod2x details belong to the two layers of the blend.
          if ( details == 2 && mode == 1u ) amount *= i == 0 ? 1.0 - factor : factor;
          if ( mode == 1u ) albedo *= mix( vec3( 1.0 ), texel.rgb * tint * 1.9922, amount );
          else if ( mode == 2u || mode == 4u ) {
            vec3 d = texel.rgb * tint * 0.9961, g = worldLinearToSrgb( albedo );
            albedo = mix( albedo, worldSrgbToLinear( mix( d * g * 2.0, 1.0 - ( 1.0 - d ) * ( 1.0 - g ) * 2.0, step( 0.5, g ) ) ), amount );
          }
          if ( mode >= 3u ) {
            vec3 d = worldDecodeNormal( worldRead( worldExtraMaps, refs.z, refs.w, at, vec4( 0.501961 ) ).rg );
            d = mix( vec3( 0.0, 0.0, 1.0 ), d, amount * last.y );
            normal = normal * d.z + vec3( normal.z * d.z * d.xy, 0.0 );
          }
        }
      #endif
      // The tint of the material, of the placed object and of the vertices, everywhere or under the mask.
      vec3 objectTint = vec3( unpackHalf2x16( object.x ), unpackHalf2x16( object.y ).x );
      vec3 tint = vec3( unpackHalf2x16( tints.x ), rest.x ) * mix( vec3( 1.0 ), objectTint, unpackHalf2x16( base.z ).y );
      tint *= vWorldColor.rgb;
      if ( ( flags & WF_TINT_MASKED ) != 0u ) albedo *= 1.0 - tintMask * ( 1.0 - tint );
      else if ( ( flags & WF_TINT_NONE ) == 0u ) albedo *= tint;
      if ( ( flags & WF_COLOR_ADJUST ) != 0u ) {
        uvec4 a = worldRow( WORLD_GENERIC_ROW + 16 ), b = worldRow( WORLD_GENERIC_ROW + 17 );
        albedo = max( worldColorMatrix( a, b.xy, albedo ), vec3( 0.0 ) );
      }
      float metal = mix( rest.y, unpackHalf2x16( worldRow( WORLD_GENERIC_MORE + 1 ).w ).y, factor ), roughness = packedNormal.b;
      #ifdef WORLD_METAL_MAP
        if ( ( flags & WF_METAL_MAP ) != 0u ) { uvec4 m = worldRow( WORLD_GENERIC_ROW + 12 ); metal = worldRead( worldExtraMaps, m.x, m.y, at1, vec4( 0.0 ) ).g; }
      #endif
      if ( ( flags & WF_METAL_FROM_ALPHA ) != 0u ) metal = colorAlpha;
      #ifdef WORLD_DECAL
        if ( ( flags & WF_DECAL ) != 0u ) {
          uvec4 d = worldRow( WORLD_GENERIC_ROW + 12 );
          vec4 decal = worldRead( worldExtraMaps, d.z, d.w, worldEitherUv( ( flags & WF_DECAL_UV2 ) != 0u, at1 ), vec4( 1.0, 1.0, 1.0, 0.0 ) );
          albedo = ( flags & WF_DECAL_MULTIPLY ) != 0u ? albedo * decal.rgb : mix( albedo, decal.rgb, decal.a );
        }
      #endif
      vec3 glow = vec3( 0.0 );
      #ifdef WORLD_EMISSIVE
        if ( ( flags & WF_EMISSIVE ) != 0u ) {
          uvec4 g = worldRow( WORLD_GENERIC_ROW + 14 );
          vec2 a = unpackHalf2x16( g.z ), b = unpackHalf2x16( g.w );
          glow = vec3( a, b.x ) * worldRead( worldExtraMaps, g.x, g.y, worldEitherUv( ( flags & WF_EMISSIVE_UV2 ) != 0u, at1 ), vec4( 1.0 ) ).rgb * mix( vec3( 1.0 ), albedo, b.y );
        }
      #endif
      float opacity = colorAlpha;
      #ifdef WORLD_TRANSMISSIVE
        if ( ( flags & WF_TRANSMISSIVE ) != 0u ) {
          uvec4 t = worldRow( WORLD_GENERIC_MORE + 2 );
          vec2 a = unpackHalf2x16( t.z ), b = unpackHalf2x16( t.w );
          worldThroughColor = b.y > 0.5 ? albedo : vec3( a, b.x ) * worldRead( worldExtraMaps, t.x, t.y, at1, vec4( 1.0 ) ).rgb * tint;
        }
      #endif
      #if defined( WORLD_FOLIAGE ) && defined( WORLD_PAINT )
        if ( ( flags & WF_FOLIAGE ) != 0u ) {
          uvec4 f = worldRow( WORLD_GENERIC_ROW + 15 );
          vec2 gradient = unpackHalf2x16( f.x ), shade = unpackHalf2x16( f.y ), graze = unpackHalf2x16( f.z );
          uvec4 look = worldRow( WORLD_GENERIC_MORE + 3 );
          roughness = worldContrast( roughness, unpackHalf2x16( look.x ) );
          normal = normalize( vec3( normal.xy * unpackHalf2x16( look.y ).x, normal.z ) );
          ao *= mix( 1.0, pow( max( vWorldPaint.a, 1e-4 ), shade.x ), shade.y );
          albedo *= 1.0 + gradient.y * pow( max( vWorldPaint.r, 1e-4 ), gradient.x );
          if ( graze.x > 0.0 ) {
            vec3 face = normalize( cross( wDx, wDy ) ), view = cameraPosition - wWorld;
            opacity *= pow( max( abs( dot( normalize( view ), face ) ), 1e-3 ), graze.x );
          }
          opacity *= mix( 1.0, graze.y, clamp( length( cameraPosition - wWorld ) * ${SOURCE_UNITS} / max( unpackHalf2x16( f.w ).x, 1.0 ), 0.0, 1.0 ) );
        }
      #endif
      return WorldSurface( albedo, ao, roughness, metal, normal, opacity, glow );
    }
  #endif
`

const FRAGMENT_SURFACE = `
  float faceSide = gl_FrontFacing ? 1.0 : - 1.0;
  vec3 worldFaceNormal = inverseTransformDirection( normalize( vNormal ), viewMatrix );
  #ifdef DOUBLE_SIDED
    worldFaceNormal *= faceSide;
  #endif
  worldSurfaceFrame( worldFaceNormal );
  uvec4 worldBase = worldRow( 0 );
  uint worldFlagBits = worldBase.x;
  WorldSurface surface = worldSurface();
  #ifdef WORLD_MASKED
    {
      // With multisampling the cutout's edge covers part of a pixel's samples; without, it is a plain cut.
      float cut = surface.opacity - unpackHalf2x16( worldBase.y ).x, coverage = clamp( cut / max( fwidth( surface.opacity ), 1e-4 ) + 0.5, 0.0, 1.0 );
      if ( worldCoverage > 0.5 ? coverage <= 0.0 : cut < 0.0 ) discard;
      diffuseColor.a = worldCoverage > 0.5 ? coverage : 1.0;
    }
  #endif
  vec3 worldShaded = wT * surface.normal.x + wB * surface.normal.y + wN * surface.normal.z;
  #if defined( WORLD_BEVEL ) && ! defined( WORLD_FAMILY_E ) && defined( WORLD_PAINT )
    {
      vec2 slope = vec2( dFdx( worldBevelBlend ), dFdy( worldBevelBlend ) ), shape = unpackHalf2x16( worldRow( WORLD_GENERIC_ROW + 3 ).y );
      vec3 bevel = cross( wDy * ${SOURCE_UNITS} + wN * slope.y * shape.x, wDx * ${SOURCE_UNITS} + wN * slope.x * shape.x );
      float size = dot( bevel, bevel );
      if ( ( worldFlagBits & WF_BEVEL ) != 0u && size > 0.0 ) {
        bevel *= inversesqrt( size );
        worldShaded += ( dot( bevel, wN ) < 0.0 ? - bevel : bevel ) * clamp( ( 1.0 - 2.0 * abs( 0.5 - worldBevelBlend ) ) * shape.y, 0.0, 1.0 );
      }
    }
  #endif
  worldShaded = normalize( worldShaded );
  // The baked light's direction and the probes read the normal in these two frames.
  vec3 worldShadedTs = vec3( dot( worldShaded, wT ), dot( worldShaded, wB ), dot( worldShaded, wN ) );
  diffuseColor.rgb = surface.albedo;
  totalEmissiveRadiance = surface.glow;
`

const FRAGMENT_LIGHTS_MAPS = `
  #ifdef WORLD_LIGHTMAP
    irradiance = worldBakedIrradiance( vWorldLight, worldShadedTs, ( worldFlagBits & WF_FLAT_LIGHTMAP ) != 0u ) * lightMapIntensity * bakedTint;
    #ifdef CS_STATIONARY_LIGHTS
      irradiance += PI * csStationaryIrradiance( vWorldLight, worldShaded );
    #endif
  #elif defined( WORLD_PROBES )
    {
      vec4 probe = worldProbeIrradiance( wWorld.zxy * ${SOURCE_UNITS}, worldShaded.zxy );
      irradiance = mix( irradiance, probe.rgb * PI * worldAmbient, probe.a );
    }
  #endif
`

const FRAGMENT_OCCLUSION = `
  reflectedLight.indirectDiffuse *= surface.ao;
  if ( ( worldFlagBits & WF_AO_ON_DIRECT ) != 0u ) reflectedLight.directDiffuse *= surface.ao;
  #ifdef WORLD_CUBEMAPS
    if ( ( worldFlagBits & WF_INDIRECT_SPECULAR ) != 0u ) {
      vec3 taken = vec3( 0.0 );
      vec3 mirrored = worldReflection( wWorld.zxy * ${SOURCE_UNITS}, worldShaded.zxy, normalize( cameraPosition - wWorld ).zxy, material.roughness,
        material.specularColorBlended, material.dfg, irradiance * RECIPROCAL_PI, taken );
      reflectedLight.indirectSpecular += mirrored * surface.ao;
      reflectedLight.indirectDiffuse *= 1.0 - taken;
    }
  #endif
  #ifdef CS_STATIONARY_LIGHTS
    reflectedLight.directSpecular += worldLampSpecular;
  #endif
`

const chunk = (source, name, code) => {
  const mark = `#include <${name}>`
  if (!source.includes(mark)) throw new Error(`three's shader has no ${name} chunk any more.`)
  return source.replace(mark, () => code)
}

/** The program switches of a batch: what its key, its attributes and the map's materials need. */
export function worldDefines(key, attributes, features, light) {
  // The fog chunk takes the fragment's place from the surface frame instead of a varying of its own.
  const defines = { [`WORLD_FAMILY_${key.family}`]: '', CS_FOG_RAY: '( wWorld - cameraPosition )' }
  const on = (test, name) => { if (test) defines[name] = '' }
  const blended = attributes.paint
  on(key.masked, 'WORLD_MASKED'); on(key.light === 'map', 'WORLD_LIGHTMAP'); on(blended, 'WORLD_PAINT'); on(attributes.color, 'WORLD_COLOR'); on(attributes.uv2, 'WORLD_UV2')
  if (key.family === 'E') {
    on(key.rich && features.biplanar, 'WORLD_BIPLANAR'); on(features.overlay, 'WORLD_OVERLAY'); on(key.rich && features.layerDetail, 'WORLD_LAYER_DETAIL')
    on(key.rich && features.layer3 && blended, 'WORLD_LAYER3'); on(features.facing && blended, 'WORLD_FACING')
  } else {
    on(features.detail, 'WORLD_DETAIL'); on(features.decal, 'WORLD_DECAL'); on(features.emissive, 'WORLD_EMISSIVE'); on(features.twoway, 'WORLD_TWOWAY')
    on(features.metalMap, 'WORLD_METAL_MAP'); on(features.clamp, 'WORLD_CLAMP'); on(features.transmissive, 'WORLD_TRANSMISSIVE'); on(features.foliage && blended, 'WORLD_FOLIAGE')
  }
  on(features.border && blended, 'WORLD_BORDER'); on(features.bevel && blended, 'WORLD_BEVEL')
  return { ...defines, ...light?.defines?.(key) }
}

const blankLight = () => { const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); texture.needsUpdate = true; return texture }

/**
 * One batch's material. `shared` holds what every batch reads: { uniforms, features, textures, blank, light }, with
 * `light` from createWorldLighting (map-native-light.mjs). `sky` holds the uniforms of a 3D sky (map-skybox.mjs).
 */
export function createWorldMaterial(key, shared, attributes) {
  const material = new THREE.MeshStandardMaterial({ side: key.doubleSided ? THREE.DoubleSide : THREE.FrontSide })
  const { light } = shared, lightmapped = key.light === 'map'
  shared.coverage ??= { value: 0 }
  const defines = worldDefines(key, attributes, shared.features, light)
  material.name = `world ${key.id}`
  if (key.masked) {
    // Alpha only says how much of the pixel is covered: the blending keeps it out of the image.
    Object.assign(material, { alphaToCoverage: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor })
    material.onBeforeRender = renderer => {
      const target = renderer.getRenderTarget()
      shared.coverage.value = (target?.userData?.samples ?? target?.samples ?? 0) > 0 ? 1 : 0
    }
  }
  material.userData.worldBatch = true
  // The scene look finds lightmapped materials by these fields; the shader reads only the factor and the tint.
  material.userData.bakedTint = new THREE.Color(1, 1, 1)
  if (lightmapped) {
    shared.blankLight ??= blankLight()
    material.lightMap = shared.blankLight
    material.lightMapIntensity = light.lightMapIntensity
  }
  material.defines = { ...material.defines, ...defines }
  const pick = (family, index) => ({ value: shared.textures[index] ?? shared.blank })
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shared.uniforms, light.uniforms(key), {
      worldColorMaps: pick('C', key.arrays.C), worldNormalMaps: pick('N', key.arrays.N), worldHeightMaps: pick('H', key.arrays.H), worldExtraMaps: pick('X', key.arrays.X),
      bakedTint: { value: material.userData.bakedTint }, worldCoverage: shared.coverage,
    })
    let vertex = shader.vertexShader
    vertex = chunk(vertex, 'uv_pars_vertex', VERTEX_PARS)
    vertex = chunk(vertex, 'uv_vertex', VERTEX_MAIN)
    // A surface laid on another (F_DEPTH_BIAS) comes 0.2% nearer to the eye; it stays where it is on screen.
    vertex = chunk(vertex, 'project_vertex', shared.sky ? '#include <project_vertex>\ngl_Position = worldSkyProjection * vec4( mvPosition.xyz * ( ( worldId.y & 2u ) != 0u ? 0.998 : 1.0 ), 1.0 );'
      : '#include <project_vertex>\nif ( ( worldId.y & 2u ) != 0u ) gl_Position = projectionMatrix * vec4( mvPosition.xyz * 0.998, 1.0 );')
    if (shared.sky) {
      // The scenery behind the map reaches far past the camera's own far plane (map-skybox.mjs).
      vertex = `uniform mat4 worldSkyProjection;\n${vertex}`
      Object.assign(shader.uniforms, shared.sky)
    }
    shader.vertexShader = vertex
    let fragment = shader.fragmentShader
    fragment = chunk(fragment, 'uv_pars_fragment', `uniform vec3 bakedTint;\nuniform float worldCoverage;\n${FRAGMENT_PARS}`)
    // The look dims the sky through its materials' colour.
    fragment = chunk(fragment, 'map_fragment', shared.sky ? FRAGMENT_SURFACE.replace('diffuseColor.rgb = surface.albedo;', 'diffuseColor.rgb *= surface.albedo;') : FRAGMENT_SURFACE)
    fragment = chunk(fragment, 'alphatest_fragment', '')
    fragment = chunk(fragment, 'roughnessmap_fragment', 'float roughnessFactor = surface.roughness;')
    fragment = chunk(fragment, 'metalnessmap_fragment', '#ifdef WORLD_CUBEMAPS\n float metalnessFactor = surface.metal;\n #else\n float metalnessFactor = 0.0;\n #endif')
    fragment = chunk(fragment, 'normal_fragment_maps', 'normal = normalize( ( viewMatrix * vec4( worldShaded, 0.0 ) ).xyz );')
    fragment = chunk(fragment, 'emissivemap_fragment', '')
    // Light: the sun's shadow and the lamps come from the bake, the rest of three's loop stays.
    fragment = chunk(fragment, 'lights_pars_begin', `#include <lights_pars_begin>\n${WORLD_LIGHT_GLSL}`)
    fragment = chunk(fragment, 'shadowmap_pars_fragment', `#include <shadowmap_pars_fragment>\n${light.shadowPars}`)
    fragment = chunk(fragment, 'lights_physical_fragment', `#include <lights_physical_fragment>
      material.specularColor = vec3( unpackHalf2x16( worldBase.z ).x );
      material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
      vec3 worldReflectance = material.specularColorBlended;
      if ( ( worldFlagBits & WF_DIRECT_SPECULAR ) == 0u ) { material.specularColorBlended = vec3( 0.0 ); material.specularF90 = 0.0; }`)
    fragment = chunk(fragment, 'lights_fragment_begin', light.directLights)
    fragment = chunk(fragment, 'lights_fragment_maps', `material.specularColorBlended = worldReflectance;\nmaterial.specularF90 = 1.0;\n${light.lampSetup}\n${FRAGMENT_LIGHTS_MAPS}`)
    fragment = chunk(fragment, 'aomap_fragment', FRAGMENT_OCCLUSION)
    shader.fragmentShader = fragment
  }
  material.customProgramCacheKey = () => `world:${light.cacheKey}${shared.sky ? ':sky' : ''}`
  return material
}

/** Masked batches need their cutouts in shadow maps and depth passes; opaque ones use three's own depth materials. */
export function createWorldDepthMaterial(key, shared, kind = 'depth') {
  if (!key.masked) return undefined
  const material = kind === 'distance' ? new THREE.MeshDistanceMaterial() : new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  material.side = key.doubleSided ? THREE.DoubleSide : THREE.FrontSide
  material.name = `world ${kind} ${key.id}`
  material.userData.worldBatch = true
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shared.uniforms, { worldColorMaps: { value: shared.textures[key.arrays.C] ?? shared.blank } })
    shader.vertexShader = chunk(chunk(shader.vertexShader, 'uv_pars_vertex', 'attribute highp uvec2 worldId;\nflat varying highp uint vWorldId;\nvarying vec2 vWorldUv;'),
      'uv_vertex', 'vWorldId = worldId.x; vWorldUv = uv;')
    shader.fragmentShader = chunk(chunk(shader.fragmentShader, 'uv_pars_fragment',
      `precision highp sampler2DArray;\nflat varying highp uint vWorldId;\n#define worldId vWorldId\nvarying vec2 vWorldUv;\nuniform sampler2DArray worldColorMaps;\n${WORLD_UNPACK_GLSL}\n${WORLD_TABLE_GLSL}`),
    'alphatest_fragment', `{
        int row = worldLayerRow( 0 );
        uvec4 refs = worldRow( row );
        vec3 r0 = uintBitsToFloat( worldRow( row + 2 ).xyz ), r1 = uintBitsToFloat( worldRow( row + 3 ).xyz );
        vec2 dx = dFdx( vWorldUv ), dy = dFdy( vWorldUv );
        dx = vec2( dot( r0.xy, dx ), dot( r1.xy, dx ) ); dy = vec2( dot( r0.xy, dy ), dot( r1.xy, dy ) );
        vec2 at = worldClamp( worldRow( 0 ).x, vec2( dot( r0.xy, vWorldUv ) + r0.z, dot( r1.xy, vWorldUv ) + r1.z ), dx, dy );
        vec4 color = worldFetch( worldColorMaps, refs.x, refs.y, at, dx, dy, vec4( 1.0 ) );
        if ( color.a < unpackHalf2x16( worldRow( 0 ).y ).x ) discard;
      }`)
  }
  material.customProgramCacheKey = () => `world-${kind}`
  return material
}
