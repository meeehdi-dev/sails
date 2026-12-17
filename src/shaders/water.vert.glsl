uniform vec2 uOceanC; uniform vec4 uWA[4]; uniform vec2 uWB[4]; uniform float uWaveStr; uniform float uWP[4]; uniform vec3 uCalm[12]; uniform int uCalmN;  // uWP: per-wave phase of the floating origin (CPU, doubles)
varying vec3 vW; varying vec2 vB; varying float vH; varying float vJ; varying vec3 vNs; varying float vCalm;
void main(){
  vec3 base=(modelMatrix*vec4(position,1.0)).xyz; vec3 d=vec3(0.0);
  float dxx=0.0,dzz=0.0,dxz=0.0,dyx=0.0,dyz=0.0;
  // calm field (mirror of calmAt in waves.ts): amplitude multiplier from the distance to the nearest island waterline (xy = local centre, z = radius).
  // Its gradient is ignored in the normal/Jacobian: it varies over ~100 m, far slower than the waves.
  float calm=1.0;
  for(int j=0;j<12;j++){
    if(j>=uCalmN) break;
    float t=clamp((length(base.xz-uCalm[j].xy)-uCalm[j].z)/140.0,0.0,1.0);
    calm=min(calm,0.12+0.88*t*t*(3.0-2.0*t));
  }
  vCalm=calm;
  // height fades out over a long ramp toward the plane edge (flat far ring takes over; CPU height unaffected). The normal keeps the un-faded amplitude, so shading shows the wave pattern up to the edge.
  float calmN=calm; calm*=1.0-smoothstep(90.0,190.0,length(base.xz-uOceanC));
  for(int i=0;i<4;i++){
    vec4 w=uWA[i]; float a=w.w*uWaveStr*calm, an=w.w*uWaveStr*calmN;
    float ph=w.z*(w.x*base.x+w.y*base.z)+uWP[i], c=cos(ph), s=sin(ph), q=uWB[i].y*a*w.z;
    d.xz+=w.xy*(uWB[i].y*a*c); d.y+=a*s;
    dxx-=q*s*w.x*w.x; dzz-=q*s*w.y*w.y; dxz-=q*s*w.x*w.y;          // horizontal displacement partials
    dyx+=an*w.z*c*w.x; dyz+=an*w.z*c*w.y;                            // height slopes
  }
  vJ=(1.0+dxx)*(1.0+dzz)-dxz*dxz;                                  // Gerstner Jacobian: <1 where the surface folds
  vNs=normalize(cross(vec3(dxz,dyz,1.0+dzz),vec3(1.0+dxx,dyx,dxz)));
  vec3 p=base+d; vW=p; vB=base.xz; vH=d.y/1.2;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0);
}
