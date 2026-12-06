#version 300 es
precision mediump float;

uniform sampler2D u_tex;
uniform vec2 u_halfPixel;
uniform float u_offset;

in vec2 v_uv;
out vec4 fragColor;

// Dual Kawase 8-tap upsample blur pass (140x70 -> 280x140).
void main() {
    vec2 hp = u_halfPixel * u_offset;
    vec2 uvMin = vec2(0.002);
    vec2 uvMax = vec2(0.998);

    vec4 sum = vec4(0.0);
    sum += texture(u_tex, clamp(v_uv + vec2(-hp.x * 2.0, 0.0), uvMin, uvMax));
    sum += texture(u_tex, clamp(v_uv + vec2(-hp.x, hp.y), uvMin, uvMax)) * 2.0;
    sum += texture(u_tex, clamp(v_uv + vec2(0.0, hp.y * 2.0), uvMin, uvMax));
    sum += texture(u_tex, clamp(v_uv + vec2(hp.x, hp.y), uvMin, uvMax)) * 2.0;
    sum += texture(u_tex, clamp(v_uv + vec2(hp.x * 2.0, 0.0), uvMin, uvMax));
    sum += texture(u_tex, clamp(v_uv + vec2(hp.x, -hp.y), uvMin, uvMax)) * 2.0;
    sum += texture(u_tex, clamp(v_uv + vec2(0.0, -hp.y * 2.0), uvMin, uvMax));
    sum += texture(u_tex, clamp(v_uv + vec2(-hp.x, -hp.y), uvMin, uvMax)) * 2.0;

    fragColor = sum / 12.0;
}
