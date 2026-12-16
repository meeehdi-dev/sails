// Post stack: haze -> bloom + godrays -> lens flare -> grade -> vignette -> dither + grain. Strengths are 0 = off (uniform branches).
// Depth (tDepth) is the under pass: scene without ocean, so water reads as "sky" there; water distance comes from the sea plane instead.
uniform sampler2D tDiffuse,tRays,tBloom,tDepth;
uniform vec3 uRayCol,uCamR,uCamU,uCamF,uCamPos,uHi,uSh; uniform vec2 uSatCon;
uniform vec2 uLight; uniform float uFlare,uRayStr,uHaze,uBloom,uGrade,uVig,uGrain,uDepthOn;
uniform vec2 uRes; uniform float uTime,uFogDens;
uniform vec3 uSunDir,uSunCol,uFogColor,uZenith,uMoonDir,uMoonCol,uAmbient; uniform float uWaterY,uSnow,uUwRays; uniform vec2 uWaterGrad;
varying vec2 vUv;
const vec3 LW=vec3(0.299,0.587,0.114);
float linZ(float d){ return 2.0*Z_NEAR*Z_FAR/((Z_FAR+Z_NEAR)-(d*2.0-1.0)*(Z_FAR-Z_NEAR)); }
float ign(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); } // sin-free hash (Dave Hoskins)
vec3 hash33(vec3 p){ p=fract(p*0.1031); p+=dot(p,p.zyx+31.32); return fract((p.xxy+p.yzz)*p.zyx); }
const vec3 SIGMA=vec3(0.30,0.075,0.05);                                  // water absorption per metre: red goes first
void main(){
  float asp=uRes.x/uRes.y;
  vec2 q=vUv*2.0-1.0;
  vec3 ray=uCamR*q.x+uCamU*q.y+uCamF;
  vec3 rd=normalize(ray);
  // waterline height at the near plane (m, <0 = under), following the wave slope; its screen gradient gives the distance to the line in px
  float wl=uCamPos.y+ray.y*Z_NEAR-(uWaterY+Z_NEAR*dot(uWaterGrad,ray.xz));
  bool uw=wl<0.0;
  float edge=max(abs(q.x),abs(q.y)), fade=smoothstep(1.0,0.7,edge);
  vec2 suv=uw?vUv+vec2(sin(vUv.y*40.0+uTime*1.6)+sin(vUv.y*13.0-vUv.x*21.0+uTime*0.9),sin(vUv.x*34.0-uTime*1.3)+sin(vUv.x*17.0+vUv.y*11.0-uTime*1.1))*0.0015*fade:vUv;
  vec3 c=texture2D(tDiffuse,suv).rgb;
  c=clamp(c,0.0,1.0);
  if(uw){
    float dep=max(uWaterY-uCamPos.y,0.0), d=24.0;                          // low quality (no depth): fixed distance
    if(uDepthOn>0.5){
      float d0=texture2D(tDepth,vUv).r;
      if(d0<0.99999) d=linZ(d0)*length(ray);
      else d=rd.y>0.01?dep/rd.y:Z_FAR;                                     // sky = the surface seen from below (no ocean in the under pass)
      d=min(d,Z_FAR);
      if(rd.y>0.01) d=min(d,dep/rd.y);                                    // air beyond the surface does not absorb (Snell window)
    }
    vec3 light=uAmbient+uSunCol*0.35+uMoonCol*0.2;
    vec3 T=exp(-d*SIGMA);
    vec3 inscatter=vec3(0.05,0.3,0.42)*light*exp(-dep*SIGMA)*1.4;          // light at depth has lost its red
    c=c*T+inscatter*(1.0-T);
    if(uUwRays>0.0) c+=texture2D(tRays,vUv).r*uUwRays*(uSunCol+uMoonCol*0.6)*vec3(0.45,0.95,1.0)*exp(-dep*SIGMA); // volume shafts (uwrays.frag)
    if(uSnow>0.5&&uDepthOn>0.5){                                           // marine snow: 3 layers of drifting specks along the view ray
      float px=2.0*length(uCamU)/uRes.y;                                   // metres per pixel at 1 m
      for(int i=0;i<3;i++){
        float D=i==0?2.0:(i==1?5.0:10.0);
        vec3 p=uCamPos+rd*D;
        if(D<d&&p.y<uWaterY){
          p+=vec3(0.04,-0.07,0.03)*uTime*(1.0+float(i)*0.3);
          float cs=D*0.12; vec3 cell=floor(p/cs), h=hash33(cell+float(i)*17.0);
          float a=step(0.5,h.x)*(1.0-smoothstep(px*D*0.6,px*D*1.2,length(p-(cell+0.2+0.6*h.yzx)*cs)));
          c+=a*exp(-D*SIGMA)*light*vec3(0.5,0.8,0.9)*0.9;
        }
      }
    }
  }
  float wpx=wl/max(length(vec2(dFdx(wl),dFdy(wl))),1e-6);                  // signed px to the waterline
  float mn=1.0-smoothstep(1.0,3.0,abs(wpx));                              // ~3 px meniscus: dark core, light edge
  if(mn>0.0){                                                              // the near-plane cut only matches the (faceted) mesh to a few cm: draw it only where the image really changes across it (water edge), not over open sky
    vec2 gd=vec2(dFdx(wl),dFdy(wl)), sd=gd/max(length(gd),1e-9)*5.0/uRes;
    mn*=smoothstep(0.05,0.12,length(texture2D(tDiffuse,vUv+sd).rgb-texture2D(tDiffuse,vUv-sd).rgb));
  }
  if(mn>0.0) c=mix(c,abs(wpx)<1.5?c*0.55:c+vec3(0.12,0.16,0.18),mn);
  if(!uw && uDepthOn>0.5 && uHaze>0.0){
    float d0=texture2D(tDepth,vUv).r, sd=-1.0;                           // metres along the view ray; -1 = sky
    if(d0<0.99999) sd=linZ(d0)*length(ray);
    else if(rd.y<-0.01&&uCamPos.y>0.0) sd=min(uCamPos.y/-rd.y,Z_FAR);   // open sea
    if(sd>0.0){
      // haze: aerial perspective of the mid range (fog has not got there yet) + warm in-scatter toward the sun
      float fogF=1.0-exp(-pow(sd*uFogDens,2.0)), far=1.0-exp(-sd*uFogDens*0.36);
      float h=far*(1.0-fogF)*uHaze;
      float lum=dot(c,LW);
      c=mix(c,mix(vec3(lum),mix(uFogColor,uZenith,0.35),0.55),h*0.7);
      float sdot=max(dot(rd,uSunDir),0.0);
      c+=uSunCol*(pow(sdot,8.0)*far*0.06*uHaze);
    }
  }
  if(uBloom>0.0){
    vec3 b=texture2D(tBloom,vUv).rgb; float L=dot(b,LW);
    float k=0.35*smoothstep(0.02,0.05,L)+0.35*smoothstep(0.08,0.14,L)+0.3*smoothstep(0.2,0.3,L);   // cel bands
    c=1.0-(1.0-c)*(1.0-b/max(L,1e-3)*(k*0.35*uBloom));
  }
  if(uRayStr>0.0){
    float r=texture2D(tRays,vUv).r;
    float b=0.3*smoothstep(0.05,0.08,r)+0.4*smoothstep(0.1,0.15,r)+0.3*smoothstep(0.18,0.26,r); // cel bands
    c=1.0-(1.0-c)*(1.0-uRayCol*(min(b,0.7)*uRayStr));                                                      // screen blend
  }
  if(uFlare>0.0){
    float vis=0.0;                                                        // occlusion: 9 depth taps around the light (sail, islands, clouds block it)
    for(int i=0;i<9;i++){
      vec2 t=uLight+(vec2(float(i/3),float(i-(i/3)*3))-1.0)*0.014*vec2(1.0/asp,1.0);
      vis+=(t.x<0.0||t.x>1.0||t.y<0.0||t.y>1.0)?1.0:step(0.99999,texture2D(tDepth,t).r);
    }
    vis=smoothstep(0.2,0.9,vis/9.0)*uFlare;
    if(vis>0.0){
      vec2 A=vec2(asp,1.0), ax=vec2(0.5)-uLight;                          // aspect-corrected space: shapes are round, the axis is the true line sun -> centre
      vec2 d0=(vUv-uLight)*A;
      vec3 add=vec3(0.0);
      // anamorphic streak, anchored on the light
      float st=exp(-abs(d0.y)*55.0)*exp(-abs(d0.x)*2.2);
      add+=uRayCol*(0.5*step(0.3,st)+0.5*step(0.62,st))*0.28;
      // ghosts: centre + (centre - light) * k, so they sit on the axis and move opposite to the light (k<0 = same side as the light)
      for(int i=0;i<6;i++){
        float k=i==0?-0.45:(i==1?0.25:(i==2?0.6:(i==3?1.0:(i==4?1.6:2.4))));
        float r=i==0?0.03:(i==1?0.05:(i==2?0.028:(i==3?0.085:(i==4?0.04:0.14))));
        vec3 tc=i==0?vec3(1.0,0.75,0.45):(i==1?vec3(0.6,0.85,1.0):(i==2?vec3(1.0,0.55,0.6):(i==3?vec3(0.7,1.0,0.8):(i==4?vec3(1.0,0.85,0.5):vec3(0.75,0.7,1.0)))));
        vec2 d=(vUv-(vec2(0.5)+ax*k))*A, pp=abs(d);
        float hex=max(dot(pp,vec2(0.866,0.5)),pp.y), rd=length(d);
        float shape=(i==1||i==4)?step(hex,r):(i==3||i==5)?step(abs(rd-r),0.008)+0.3*step(rd,r):step(rd,r);
        add+=mix(uRayCol,tc,0.55)*shape*(i==3?0.22:(i==5?0.1:0.13));
        if(i==5) add+=vec3(0.9,0.3,0.4)*step(abs(rd-r*0.93),0.006)*0.1+vec3(0.3,0.5,1.0)*step(abs(rd-r*1.07),0.006)*0.1; // faint chromatic ring
      }
      c=1.0-(1.0-c)*(1.0-clamp(add*vis,0.0,0.6));
    }
  }
  if(uGrade>0.0){
    vec3 g=c*mix(uSh,uHi,smoothstep(0.1,0.8,dot(c,LW)));               // split-tone: cool shadows, warm highlights
    g=mix(vec3(dot(g,LW)),g,uSatCon.x);
    g=mix(g,g*g*(3.0-2.0*g),uSatCon.y);
    c=mix(c,clamp(g,0.0,1.0),uGrade);
  }
  if(uVig>0.0){
    float v=smoothstep(0.4,1.2,length(q*vec2(uRes.x/uRes.y,1.0))*0.62);
    c*=mix(vec3(1.0),vec3(0.7,0.72,0.82),v*0.5*uVig);
  }
  c=clamp(c,0.0,1.0);
  float f=floor(mod(uTime*20.0,61.0));
  vec2 p=gl_FragCoord.xy+vec2(f*5.588,f*17.27);
  c+=(ign(p)+ign(p+vec2(31.7,19.3))-1.0)/255.0;                          // triangular dither: kills banding in sky gradients
  if(uGrain>0.0){ float l=dot(c,LW); c+=(ign(p*1.37+vec2(7.1,3.9))-0.5)*(uGrain*0.012*(0.45+0.55*(1.0-abs(2.0*l-1.0)))); }
  gl_FragColor=vec4(c,1.0);
}
