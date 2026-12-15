// Clouds: toon-banded, coloured by the sun's elevation like real life (white -> gold -> orange -> pink/crimson afterglow -> cool dusk -> moonlit silver),
// plus a banded silver lining when looking toward the sun / moon. uGrey = weather grey (0..1).
uniform float uGrey,uFlash,uFlashAz; varying vec3 vN; varying vec3 vW;
void main(){
  vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n;
  vec3 V=normalize(vW-cameraPosition);                                    // camera -> cloud
  float hf=smoothstep(50.0,160.0,vW.y);
  float s=uSunDir.y+0.07*hf;                                              // higher clouds keep the sun (and its colour) for longer
  float day=smoothstep(-0.08,0.12,s);
  vec3 orange=vec3(1.0,0.5,0.22), gold=vec3(1.0,0.78,0.45), white=vec3(1.0,0.97,0.9);
  vec3 sunT=mix(mix(orange,gold,smoothstep(0.0,0.12,s)),white,smoothstep(0.12,0.4,s));
  float ndl=dot(n,uSunDir);
  vec3 col=uAmbient*vec3(0.9,0.99,1.18)+vec3(0.04,0.06,0.1)*day+sunT*(0.95*day*tb(ndl));        // cool shadow side, tinted sunlit side
  // afterglow: a bell on the sun's elevation (peaks just under the horizon); undersides and the sun-facing side go crimson -> pink -> magenta
  float ag=smoothstep(-0.2,-0.05,s)*(1.0-smoothstep(0.03,0.2,s))*(1.0-0.75*uGrey);
  float vs=dot(V,uSunDir);
  float face=clamp(0.5*ndl-0.4*n.y+0.45,0.0,1.0);
  float gl=ag*(0.45+0.55*smoothstep(-0.4,0.8,vs))*(0.45+0.3*step(0.35,face)+0.25*step(0.62,face));
  vec3 glowC=mix(vec3(1.0,0.5,0.3),vec3(0.95,0.22,0.34),smoothstep(0.04,-0.02,s));
  glowC=mix(glowC,vec3(0.78,0.3,0.66),smoothstep(-0.04,-0.13,s));
  col=mix(col,glowC*mix(0.5,1.15,smoothstep(-0.16,0.0,s)),gl);
  // moonlight
  col+=uMoonCol*tb(dot(n,uMoonDir));
  // silver lining: grazing faces toward the sun (strong) and the moon (weak)
  float edge=1.0-abs(dot(n,V)), rim=0.6*step(0.5,edge)+0.4*step(0.72,edge);
  float fs=smoothstep(0.3,0.92,vs)*(smoothstep(-0.12,0.05,s))*(1.0-0.7*uGrey);
  col+=mix(glowC,sunT,day)*rim*fs*0.6;
  float fm=smoothstep(0.55,0.96,dot(V,uMoonDir))*smoothstep(-0.05,0.15,uMoonDir.y);
  col+=uMoonCol*rim*fm*0.7;
  // weather: darker, desaturated, undersides heaviest
  float lum=dot(col,vec3(0.3,0.59,0.11));
  col=mix(col,vec3(lum)*vec3(0.88,0.92,1.0),uGrey*0.75);
  col*=1.0-0.55*uGrey*(0.6+0.5*clamp(-n.y,0.0,1.0));
  if(uFlash>0.0){ float da=abs(mod(atan(V.x,V.z)-uFlashAz+3.14159265,6.2831853)-3.14159265); col+=vec3(0.7,0.8,1.0)*uFlash*0.6*(0.4+0.6*exp(-da*da*1.5)); }
  float kc=max(0.3*uFogDens,0.0021)/max(uFogDens,1e-4); // floor the cloud fog density so far puffs still melt into the haze
  gl_FragColor=vec4(applyFog(col,vW,kc*(1.0-0.4*hf)),1.0);
}
