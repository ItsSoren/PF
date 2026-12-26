// Cast a ray from a unit planet toward the star, in the same frame as the tilted rings.
export const ringShadow = /* glsl */ `
uniform vec3 uRingAxis;
uniform vec2 uRingBounds;
uniform sampler2D uRingProfile;
float ringTransmission(vec3 surface, vec3 lightDir) {
  if (uRingBounds.y <= 0.0) return 1.0;
  float incidence = dot(uRingAxis,lightDir);
  if (abs(incidence)<0.001) return 1.0;
  float ray = -dot(surface,uRingAxis)/incidence;
  float rho = length(surface + ray*lightDir);
  float t = (rho-uRingBounds.x)/(uRingBounds.y-uRingBounds.x);
  float density = texture2D(uRingProfile,vec2(clamp(t,0.0,1.0),0.5)).a;
  float inside = smoothstep(0.0,0.03,t)*(1.0-smoothstep(0.96,1.0,t));
  return 1.0-0.77*inside*density*step(0.0,ray)*smoothstep(0.001,0.04,abs(incidence));
}
`;
