/*
 * Geometry field: MIT, rit3zh/expo-glass-custom-menu 0021efd8ab0d068f155bbdac62c5f673ccc39a24.
 * Refraction/highlight recipes: Apache-2.0, Backdrop1.0.0, Copyright2025 Kyant.
 * See EXPO_GLASS_CUSTOM_MENU_LICENSE and vendor/backdrop-1.0.0/LICENSE.
 * Geometry coordinates alone are adapted; the original channel weights remain.
 */
package expo.modules.liquidglass

private const val MenuFieldSdfFunctions = """
float2 nativeGlassSafeNormal(float2 v) {
    return v / max(length(v), 0.000001);
}
float3 nativeGlassRoundedField(float2 point, float2 halfExtent, float2 radii, float normalMix) {
    if (min(abs(radii.x), abs(radii.y)) <= 0.000001) {
        float2 edge = abs(point) - halfExtent;
        float2 signs = float2(point.x < 0.0 ? -1.0 : 1.0, point.y < 0.0 ? -1.0 : 1.0);
        float2 normal = signs * (edge.x > edge.y ? float2(1.0, 0.0) : float2(0.0, 1.0));
        float2 oval = nativeGlassSafeNormal(float2(point.x, point.y * halfExtent.x / max(halfExtent.y, 0.000001)));
        return float3(max(edge.x, edge.y), nativeGlassSafeNormal(mix(normal, oval, normalMix)));
    }
    float2 r = max(abs(radii), float2(0.001));
    float radius = min(r.x, r.y);
    float2 inverseAxis = radius / r;
    float2 local = point * inverseAxis;
    float2 extent = halfExtent * inverseAxis;
    float expandedRadius = radius * 1.5286649465560913;
    float2 curvature = clamp(2.8915570351735034 -
        1.4457785175867517 * (extent * 2.0) / expandedRadius, 0.0, 1.0);
    float baseRadius = mix(expandedRadius, radius, max(curvature.x, curvature.y));
    float2 edge = abs(local) - extent;
    float2 circle = edge + baseRadius;
    float interior = min(max(circle.x, circle.y), 0.0);
    float2 z = max((edge + expandedRadius) / expandedRadius, 0.0);
    float largest = max(z.x, z.y);
    float t = largest > 0.0 ? clamp(min(z.x, z.y) / largest, 0.0, 1.0) : 0.0;
    float d = length(z);
    float polynomial = ((((-0.926054 * t + 3.15601) * t - 3.64122) * t +
        1.26803) * t + 0.268531) * t * t;
    float raw = d + 1.0 - 1.0 / (1.0 - polynomial * clamp(d, 0.0, 1.0));
    float alternate = 0.3458344340324402 +
        0.6541655659675598 * length(max(1.5286649465560913 * z - 0.528665, 0.0));
    float weight = clamp((z.y > z.x ? 1.0 : -1.0) * (t - 1.0) + 0.5, 0.0, 1.0);
    float corrected = mix(mix(raw, alternate, curvature.x), mix(raw, alternate, curvature.y), weight);
    float distance = interior + expandedRadius * (corrected - 1.0);
    float2 positiveNormal = nativeGlassSafeNormal(max(circle, 0.0));
    if (positiveNormal.x + positiveNormal.y <= 0.0)
        positiveNormal = circle.x > circle.y ? float2(1.0, 0.0) : float2(0.0, 1.0);
    float2 normal = positiveNormal * float2(local.x < 0.0 ? -1.0 : 1.0, local.y < 0.0 ? -1.0 : 1.0);
    float2 oval = nativeGlassSafeNormal(float2(local.x, local.y * extent.x / max(extent.y, 0.000001)));
    normal = nativeGlassSafeNormal(mix(normal, oval, normalMix));
    return float3(distance, normal * inverseAxis);
}
"""
private const val MenuFieldFunctions = MenuFieldSdfFunctions + """
uniform float2 center;
uniform float2 halfSize;
uniform float2 cornerRadii;
uniform float secondaryEnabled;
uniform float2 secondaryCenter;
uniform float2 secondaryHalfSize;
uniform float2 secondaryRadii;
uniform float smoothing;
uniform shader smoothedField;
uniform float smoothedFieldEnabled;
uniform float2 fieldCoordinateScale;
uniform float2 fieldCoordinateOffset;
uniform float2 fieldExtent;
float3 liquidAnalyticFieldGradient(float2 point) {
    float3 a = nativeGlassRoundedField(point - center, halfSize, cornerRadii, 0.5);
    if (secondaryEnabled < 0.5) return a;
    float3 b = nativeGlassRoundedField(point - secondaryCenter, secondaryHalfSize, secondaryRadii, 0.5);
    float k = smoothing * clamp(0.5 - 0.5 * dot(a.yz, b.yz), 0.0, 1.0);
    if (k <= 0.000001) return a.x < b.x ? a : b;
    float h = clamp(0.5 + 0.5 * (a.x - b.x) / k, 0.0, 1.0);
    return float3(mix(a.x, b.x, h) - k * h * (1.0 - h), mix(a.yz, b.yz, h));
}
float3 smoothedFieldSample(float2 pixel) {
    float2 st = pixel - 0.5;
    float2 base = floor(st);
    float2 f = st - base;
    float2 f2 = f * f;
    float2 f3 = f2 * f;
    float2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
    float2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
    float2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
    float2 w3 = f3 / 6.0;
    float2 g0 = w0 + w1;
    float2 g1 = w2 + w3;
    float2 h0 = base + 0.5 + w1 / g0 - 1.0;
    float2 h1 = base + 0.5 + w3 / g1 + 1.0;
    float3 top = float3(smoothedField.eval(float2(h0.x, h0.y)).rgb) * g0.x
        + float3(smoothedField.eval(float2(h1.x, h0.y)).rgb) * g1.x;
    float3 bottom = float3(smoothedField.eval(float2(h0.x, h1.y)).rgb) * g0.x
        + float3(smoothedField.eval(float2(h1.x, h1.y)).rgb) * g1.x;
    return top * g0.y + bottom * g1.y;
}
float3 liquidFieldGradient(float2 point) {
    if (smoothedFieldEnabled > 0.5) {
        float2 pixel = point * fieldCoordinateScale + fieldCoordinateOffset;
        if (pixel.x >= 1.5 && pixel.y >= 1.5 &&
            pixel.x <= fieldExtent.x - 1.5 && pixel.y <= fieldExtent.y - 1.5) {
            return smoothedFieldSample(pixel);
        }
    }
    return liquidAnalyticFieldGradient(point);
}
"""
private const val MenuFieldCoordinates = """
uniform float2 nodeOrigin;
uniform float2 offset;
uniform float rasterScale;
float3 menuField(float2 coord) {
    float2 physical = (coord + offset) / rasterScale + nodeOrigin;
    float3 field = liquidFieldGradient(physical);
    return float3(field.x * rasterScale, field.yz);
}
"""
internal const val MenuMorphFieldRefractionShader = """
uniform shader content;
uniform float2 size;
uniform float refractionHeight;
uniform float refractionAmount;
uniform float depthEffect;
uniform float chromaticAberration;
""" + MenuFieldFunctions + MenuFieldCoordinates + """
float circleMap(float x) {
    return 1.0 - sqrt(max(1.0 - x * x, 0.0));
}
half4 main(float2 coord) {
    float2 halfSize = size * 0.5;
    float2 centeredCoord = (coord + offset) - halfSize;
    float3 field = menuField(coord);
    float sd = field.x;
    if (-sd >= refractionHeight) return content.eval(coord);
    sd = min(sd, 0.0);
    float d = circleMap(1.0 - -sd / refractionHeight) * refractionAmount;
    float2 grad = nativeGlassSafeNormal(field.yz + depthEffect * nativeGlassSafeNormal(centeredCoord));
    float2 refractedCoord = coord + d * grad;
    if (chromaticAberration < 0.5) return content.eval(refractedCoord);
    float dispersionIntensity = chromaticAberration * ((centeredCoord.x * centeredCoord.y) / (halfSize.x * halfSize.y));
    float2 dispersedCoord = d * grad * dispersionIntensity;
    half4 color = half4(0.0);
    
    half4 red = content.eval(refractedCoord + dispersedCoord);
    color.r += red.r / 3.5;
    color.a += red.a / 7.0;
    
    half4 orange = content.eval(refractedCoord + dispersedCoord * (2.0 / 3.0));
    color.r += orange.r / 3.5;
    color.g += orange.g / 7.0;
    color.a += orange.a / 7.0;
    
    half4 yellow = content.eval(refractedCoord + dispersedCoord * (1.0 / 3.0));
    color.r += yellow.r / 3.5;
    color.g += yellow.g / 3.5;
    color.a += yellow.a / 7.0;
    
    half4 green = content.eval(refractedCoord);
    color.g += green.g / 3.5;
    color.a += green.a / 7.0;
    
    half4 cyan = content.eval(refractedCoord - dispersedCoord * (1.0 / 3.0));
    color.g += cyan.g / 3.5;
    color.b += cyan.b / 3.0;
    color.a += cyan.a / 7.0;
    
    half4 blue = content.eval(refractedCoord - dispersedCoord * (2.0 / 3.0));
    color.b += blue.b / 3.0;
    color.a += blue.a / 7.0;
    
    half4 purple = content.eval(refractedCoord - dispersedCoord);
    color.r += purple.r / 7.0;
    color.b += purple.b / 3.0;
    color.a += purple.a / 7.0;
    
    return color;
}
"""
internal const val MenuMorphFieldHighlightShader = """
uniform float angle;
uniform float falloff;
uniform float ambient;
""" + MenuFieldFunctions + MenuFieldCoordinates + """
half4 main(float2 coord) {
    float2 grad = nativeGlassSafeNormal(menuField(coord).yz);
    float2 normal = float2(cos(angle), sin(angle));
    float d = dot(grad, normal);
    float intensity = pow(abs(d), falloff);
    if (ambient < 0.5) return half4(1.0) * intensity;
    float t = step(0.0, d);
    return half4(t, t, t, 1.0) * intensity;
}
"""

// Inside the existing union clip, reconstruct the blurred stroke from the
// very same distance/normal texture as refraction. Gaussian CDF difference
// integrates a centred stroke without making a CPU A8 bitmap of the card.
internal const val MenuFieldStrokeShader = """
uniform float2 stroke;
uniform float2 normal;
uniform float falloff;
uniform float strength;
""" + MenuFieldFunctions + MenuFieldCoordinates + """
float strokeCdf(float x) {
    float z = clamp(x, -5.0, 5.0);
    return 1.0 / (1.0 + exp(-1.59576912 * z * (1.0 + 0.044715 * z * z)));
}
half4 main(float2 coord) {
    float3 field = menuField(coord);
    float distancePx = abs(field.x) / max(length(field.yz), 0.001);
    float coverage = clamp(stroke.x + 0.5 - distancePx, 0.0, 1.0);
    if (stroke.y > 0.0) {
        coverage = strokeCdf((stroke.x - distancePx) / stroke.y)
                 - strokeCdf((-stroke.x - distancePx) / stroke.y);
    }
    float d = dot(nativeGlassSafeNormal(field.yz), normal);
    float intensity = falloff > 0.0 ? pow(abs(d), falloff) : 1.0;
    return half4(1.0) * (coverage * intensity * strength);
}
"""

internal const val MenuMorphFieldPressLightShader = """
uniform float density;
uniform float4 press;
uniform float pressLift;
uniform float rimLift;
""" + MenuFieldFunctions + MenuFieldCoordinates + """
float nativeHighlightStrip(float depth, float height, float curvature, float aa) {
    float u = clamp(depth / max(height, 0.000001), 0.0, 1.0);
    float profile = mix(u < 1.0 ? 1.0 : 0.0, 1.0 - u, curvature);
    return profile * clamp(depth / aa + 0.5, 0.0, 1.0)
        * clamp((height - depth) / aa + 0.5, 0.0, 1.0);
}
half4 main(float2 coord) {
    float2 physical = (coord + offset) / rasterScale + nodeOrigin;
    float3 field = menuField(coord);
    float sdf = field.x / rasterScale;
    float aa = max(abs(field.y) + abs(field.z), .0001);
    float coverage = clamp(.5 - sdf / aa, 0.0, 1.0);
    float2 v = physical - press.xy;
    float pool = exp(-dot(v, v) / (2.0 * press.z * press.z));
    float strip = nativeHighlightStrip(-sdf, density, .75, aa);
    float light = (pressLift + pool * press.w) * coverage
        + rimLift * (.45 + .55 * pool) * strip;
    return half4(half3(light), 0.0);
}
"""
