#version 300 es
precision mediump float;

uniform sampler2D u_tex;
uniform vec2 u_halfPixel;
uniform float u_offset;

in vec2 v_uv;
out vec4 fragColor;

// Dual Kawase 5-tap downsample blur pass (280x140 -> 140x70).
void main() {
    vec2 d = u_halfPixel * u_offset;
    vec4 sum = texture(u_tex, v_uv) * 4.0;
    sum += texture(u_tex, clamp(v_uv - d, vec2(0.002), vec2(0.998)));
    sum += texture(u_tex, clamp(v_uv + d, vec2(0.002), vec2(0.998)));
    sum += texture(u_tex, clamp(v_uv + vec2(d.x, -d.y), vec2(0.002), vec2(0.998)));
    sum += texture(u_tex, clamp(v_uv - vec2(d.x, -d.y), vec2(0.002), vec2(0.998)));
    fragColor = sum * 0.125;
}
