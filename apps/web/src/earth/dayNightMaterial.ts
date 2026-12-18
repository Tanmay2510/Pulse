import * as THREE from "three";
import { subsolarPoint, sunDirection } from "./sun";

/**
 * A custom material for the globe that blends two photos by where the Sun is right now:
 * the daytime Earth on the sunlit side, city lights on the night side, with a soft twilight band.
 * Optionally it also uses a height map so mountains catch the light ("bump" relief).
 *
 * It works in "world" coordinates, so it stays correct however you spin the camera.
 */

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;
  void main() {
    vUv = uv;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D dayTexture;
  uniform sampler2D nightTexture;
  uniform sampler2D bumpTexture;
  uniform float bumpScale;   // 0 = no relief (low-power mode)
  uniform vec3 sunDirection; // unit vector towards the Sun
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;

  // Tilt the surface normal using the height map (the same trick three.js uses for bump maps).
  vec3 bumpedNormal(vec3 n) {
    if (bumpScale <= 0.0) return n;
    vec2 dSTdx = dFdx(vUv);
    vec2 dSTdy = dFdy(vUv);
    float h = texture2D(bumpTexture, vUv).r;
    float dBx = bumpScale * (texture2D(bumpTexture, vUv + dSTdx).r - h);
    float dBy = bumpScale * (texture2D(bumpTexture, vUv + dSTdy).r - h);
    vec3 sigmaX = dFdx(vWorldPosition);
    vec3 sigmaY = dFdy(vWorldPosition);
    vec3 r1 = cross(sigmaY, n);
    vec3 r2 = cross(n, sigmaX);
    float det = dot(sigmaX, r1);
    vec3 grad = sign(det) * (dBx * r1 + dBy * r2);
    return normalize(abs(det) * n - grad);
  }

  void main() {
    vec3 n = normalize(vWorldNormal);
    float sunAmount = dot(n, sunDirection);              // > 0 on the day side
    float daylight = smoothstep(-0.10, 0.12, sunAmount); // soft twilight band
    float relief = clamp(dot(bumpedNormal(n), sunDirection), 0.0, 1.0);
    vec3 day = texture2D(dayTexture, vUv).rgb * (0.40 + 0.75 * relief);
    vec3 night = texture2D(nightTexture, vUv).rgb * 1.15 + vec3(0.012, 0.018, 0.035);
    gl_FragColor = vec4(mix(night, day, daylight), 1.0);
  }
`;

export interface DayNightOptions {
  dayUrl: string;
  nightUrl: string;
  bumpUrl: string | null;
  /** Shrink textures to at most this width (saves memory on phones). */
  maxTextureWidth: number;
}

export function createDayNightMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      dayTexture: { value: null },
      nightTexture: { value: null },
      bumpTexture: { value: null },
      bumpScale: { value: 0 },
      sunDirection: { value: new THREE.Vector3(...sunDirection(subsolarPoint(new Date()))) },
    },
    vertexShader,
    fragmentShader,
  });
}

/** Points the Sun at its real position for `date`. */
export function updateSun(material: THREE.ShaderMaterial, date: Date = new Date()): void {
  (material.uniforms.sunDirection!.value as THREE.Vector3).set(...sunDirection(subsolarPoint(date)));
}

/** Loads the photos into the material. Resolves once the globe can be shown. */
export async function loadTextures(material: THREE.ShaderMaterial, options: DayNightOptions): Promise<void> {
  const [day, night, bump] = await Promise.all([
    loadTexture(options.dayUrl, options.maxTextureWidth),
    loadTexture(options.nightUrl, options.maxTextureWidth),
    options.bumpUrl ? loadTexture(options.bumpUrl, options.maxTextureWidth) : Promise.resolve(null),
  ]);
  material.uniforms.dayTexture!.value = day;
  material.uniforms.nightTexture!.value = night;
  material.uniforms.bumpTexture!.value = bump ?? day;
  material.uniforms.bumpScale!.value = bump ? 4 : 0;
  material.needsUpdate = true;
}

async function loadTexture(url: string, maxWidth: number): Promise<THREE.Texture> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not load ${url}`));
    img.src = url;
  });
  let texture: THREE.Texture;
  if (image.naturalWidth > maxWidth) {
    // Draw it smaller first, so the graphics card stores a smaller picture.
    const canvas = document.createElement("canvas");
    canvas.width = maxWidth;
    canvas.height = Math.round((maxWidth * image.naturalHeight) / image.naturalWidth);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    texture = new THREE.CanvasTexture(canvas);
  } else {
    texture = new THREE.Texture(image);
  }
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
