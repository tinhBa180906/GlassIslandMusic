#version 300 es
precision highp float;

uniform sampler2D u_blurredTex;
uniform vec2 u_resolution;      // Logical canvas size (560.0, 280.0)
uniform vec2 u_pillCenter;      // Pill center in logical top-left coordinates
uniform vec2 u_pillSize;        // Pill full width, height in logical px
uniform float u_pillRadius;     // Pill corner radius in logical px
uniform float u_docked;         // 1.0 when top-flush Docked Notch, 0.0 when Floating
uniform float u_filletRadius;   // Concave top-ear fillet radius (e.g. 12.0 px when docked)

// Prepared WBS-4.1 Split Activity Pill SDF seam (inactive when u_splitActive <= 0.001)
uniform float u_splitActive;
uniform vec2 u_splitCenter;
uniform float u_splitRadius;

// Optical refraction & bezel tuning
uniform float u_rimWidth;        // 12.0 logical px bezel curvature band
uniform float u_refractStrength; // UV refraction amplitude (e.g. 0.022)

// Adaptive smoked tint (FR-B03) & Ambient Album Glow (FR-B04)
uniform vec3 u_tintColor;
uniform float u_tintAlpha;
uniform vec3 u_dominantColor;
uniform vec3 u_accentColor;

// Cursor-tracking Specular Rim Light (FR-B02)
uniform vec2 u_mousePos;        // Mouse position in logical top-left px
uniform float u_mouseActive;    // 0.0..1.0 smoothed pointer hover factor
uniform float u_rimIntensity;   // Adaptive rim brightness

in vec2 v_uv;
out vec4 fragColor;

float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float sdBox(vec2 p, vec2 b) {
    vec2 q = abs(p) - b;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0));
}

// Flat-top, bottom-rounded box with C1-continuous concave top-left & top-right ears.
// In top-left DOM coords, p.y < 0 is TOP and p.y > 0 is BOTTOM.
// Extending the top band inward across the full body width guarantees d < 0 across the
// ear-to-body join (zero internal ridge in refraction or rim specular).
float sdDockedNotch(vec2 p, vec2 b, float r, float f) {
    float cr = (p.y > 0.0) ? r : 0.0;
    vec2 q = abs(p) - b + cr;
    float dBox = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - cr;

    if (f > 0.001) {
        float effF = min(f, max(b.y - r * 0.5, 1.0));
        vec2 ap = vec2(abs(p.x), p.y);
        vec2 bandCenter = vec2(0.0, -b.y + 0.5 * effF);
        float bandBox = sdBox(ap - bandCenter, vec2(b.x + effF, 0.5 * effF));
        vec2 arcCenter = vec2(b.x + effF, -b.y + effF);
        float earCut = effF - length(ap - arcCenter);
        float dEar = max(bandBox, earCut);
        return min(dBox, dEar);
    }
    return dBox;
}

float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}

float evalSceneSdf(vec2 logicalPos) {
    vec2 halfSize = max(u_pillSize * 0.5, vec2(1.0));
    float radius = min(u_pillRadius, min(halfSize.x, halfSize.y));
    float dMain = (u_docked > 0.5)
        ? sdDockedNotch(logicalPos - u_pillCenter, halfSize, radius, u_filletRadius)
        : sdRoundedBox(logicalPos - u_pillCenter, halfSize, radius);

    if (u_splitActive > 0.001) {
        // Liquid meniscus: strong 12px bridge mid-detachment, tapering to crisp separation
        float enterScale = smoothstep(0.0, 0.32, u_splitActive);
        float meniscusK = mix(12.0, 5.5, smoothstep(0.55, 1.0, u_splitActive)) * enterScale;
        float dSplit = length(logicalPos - u_splitCenter) - (u_splitRadius * enterScale);
        return smin(dMain, dSplit, max(meniscusK, 0.001));
    }
    return dMain;
}

// Analytical central-difference SDF normal (smooth on curved corners, zero dFdx quad artifacts).
vec2 evalSdfNormal(vec2 logicalPos) {
    const float eps = 0.75;
    float dx = evalSceneSdf(logicalPos + vec2(eps, 0.0)) - evalSceneSdf(logicalPos - vec2(eps, 0.0));
    float dy = evalSceneSdf(logicalPos + vec2(0.0, eps)) - evalSceneSdf(logicalPos - vec2(0.0, eps));
    vec2 grad = vec2(dx, dy);
    float len = length(grad);
    return (len > 1e-4) ? (grad / len) : vec2(0.0, -1.0);
}

void main() {
    // Convert WebGL bottom-left UV to logical top-left DOM coordinates (0..560, 0..280)
    vec2 logicalPos = vec2(v_uv.x * u_resolution.x, (1.0 - v_uv.y) * u_resolution.y);
    float d = evalSceneSdf(logicalPos);

    // Smooth 1px anti-aliased pill boundary; fully transparent outside
    float coverage = 1.0 - smoothstep(-0.75, 0.75, d);
    if (coverage <= 0.001) {
        fragColor = vec4(0.0);
        return;
    }

    vec2 normal = evalSdfNormal(logicalPos);

    // Curved bezel lens refraction (10-14px rim band) + subtle RGB chromatic dispersion (FR-B01)
    float rim = smoothstep(-u_rimWidth, 0.0, d);
    vec2 desktopUv = vec2(v_uv.x, 1.0 - v_uv.y);
    vec2 uvOffset = -normal * (rim * rim * u_refractStrength);
    vec2 baseUv = desktopUv + uvOffset;

    vec2 chromaShift = normal * (0.0025 * rim);
    vec2 uvMin = vec2(0.004);
    vec2 uvMax = vec2(0.996);

    float rChan = texture(u_blurredTex, clamp(baseUv + chromaShift, uvMin, uvMax)).r;
    float gChan = texture(u_blurredTex, clamp(baseUv, uvMin, uvMax)).g;
    float bChan = texture(u_blurredTex, clamp(baseUv - chromaShift, uvMin, uvMax)).b;
    vec3 refracted = vec3(rChan, gChan, bChan);

    // Subtle glass lens inner darkening near outer lip for depth
    refracted *= mix(1.0, 0.94, rim * rim * 0.55);

    // Adaptive smoked tint guaranteeing WCAG 2.1 AA contrast (FR-B03)
    vec3 glassColor = mix(refracted, u_tintColor, u_tintAlpha);

    // Soft dual-tone Ambient Album Glow inside the pill volume (FR-B04)
    vec2 relPill = (logicalPos - u_pillCenter) / max(u_pillSize * 0.5, vec2(1.0));
    float domGlow = smoothstep(1.35, 0.0, length(relPill - vec2(-0.65, -0.55)));
    float accGlow = smoothstep(1.30, 0.0, length(relPill - vec2(0.68, 0.58)));
    glassColor += u_dominantColor * (domGlow * 0.14);
    glassColor += u_accentColor * (accGlow * 0.11);

    // Inner glass bezel & top-left Fresnel sheen (faded out at top screen bezel in Docked mode)
    float topEdgeFade = (u_docked > 0.5) ? smoothstep(0.0, 2.5, logicalPos.y) : 1.0;
    float borderMask = smoothstep(-2.1, -0.45, d) * (1.0 - smoothstep(-0.35, 0.55, d)) * topEdgeFade;
    float topLeftFresnel = max(0.0, dot(normal, normalize(vec2(-0.55, -0.83))));
    float ambientRim = (0.14 + 0.24 * topLeftFresnel) * u_rimIntensity;

    // Cursor-tracking directional Specular Rim Light (FR-B02)
    float mouseDist = length(logicalPos - u_mousePos);
    float mouseFalloff = exp(-mouseDist / 115.0) * u_mouseActive;
    vec2 toMouse = normalize(u_mousePos - logicalPos + vec2(1e-4));
    float mouseAlign = 0.45 + 0.55 * max(0.0, dot(normal, toMouse));
    float cursorRim = mouseFalloff * mouseAlign * 0.68;

    glassColor += vec3(1.0) * (borderMask * (ambientRim + cursorRim));
    glassColor = clamp(glassColor, 0.0, 1.0);

    // Premultiplied alpha output for crisp WebView2 transparent compositing
    fragColor = vec4(glassColor * coverage, coverage);
}
