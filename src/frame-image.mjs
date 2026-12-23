import * as THREE from 'three';

// Reading a finished frame (scene-target.mjs resolve()) in a last full-screen pass. The frame may fill only part of its
// texture (dynamic resolution), and is then smaller than the canvas: it is enlarged with a Catmull-Rom filter, which keeps
// edges crisper than plain bilinear stretching. At full size every pixel is read exactly as it was drawn.

/** The uniforms frameImageShader reads. Set them with setFrameImage. */
export const frameImageUniforms = () => ({
  image: { value: null },
  // The used size in pixels, one over the texture's size, and 1 when the frame is smaller than the canvas.
  imageUsed: { value: new THREE.Vector2(1, 1) },
  imageTexel: { value: new THREE.Vector2(1, 1) },
  imageEnlarged: { value: 0 },
});

/** Points the uniforms at `image`: { texture, width, height, targetWidth, targetHeight }, shown at the output size. */
export function setFrameImage(uniforms, image, outputWidth, outputHeight) {
  uniforms.image.value = image.texture;
  uniforms.imageUsed.value.set(image.width, image.height);
  uniforms.imageTexel.value.set(1 / image.targetWidth, 1 / image.targetHeight);
  uniforms.imageEnlarged.value = image.width < outputWidth || image.height < outputHeight ? 1 : 0;
}

/** GLSL: `vec3 frameImage(vec2 uv)` reads the frame at uv (0 to 1 over the used part), clamped to its edge. */
export const frameImageShader = `
  uniform sampler2D image;
  uniform vec2 imageUsed, imageTexel;
  uniform float imageEnlarged;
  // Half a pixel inside the used part, so filtering never reads the rest of the texture.
  vec3 framePixel(vec2 pixel) {
    return texture2D(image, clamp(pixel, vec2(0.5), imageUsed - 0.5) * imageTexel).rgb;
  }
  vec3 frameImage(vec2 uv) {
    vec2 pixel = uv * imageUsed;
    if (imageEnlarged < 0.5) return framePixel(pixel);
    // Catmull-Rom over 4x4 pixels in five bilinear reads (the four corners weigh next to nothing).
    vec2 centre = floor(pixel - 0.5) + 0.5;
    vec2 f = pixel - centre;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
    vec2 w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w12 = w1 + w2;
    vec2 inner = centre + w2 / w12;
    vec2 before = centre - 1.0, after = centre + 2.0;
    vec3 sum = framePixel(inner) * w12.x * w12.y +
      framePixel(vec2(inner.x, before.y)) * w12.x * w0.y + framePixel(vec2(inner.x, after.y)) * w12.x * w3.y +
      framePixel(vec2(before.x, inner.y)) * w0.x * w12.y + framePixel(vec2(after.x, inner.y)) * w3.x * w12.y;
    float weight = w12.x * w12.y + w12.x * (w0.y + w3.y) + w12.y * (w0.x + w3.x);
    return clamp(sum / weight, 0.0, 1.0);
  }`;
