// Post stack: haze -> bloom + godrays -> lens flare -> grade -> vignette -> dither + grain. Strengths are 0 = off (uniform branches).
// Depth (tDepth) is the under pass: scene without ocean, so water reads as "sky" there; water distance comes from the sea plane instead.
uniform sampler2D tDiffuse,tRays,tBloom,tDepth;
uniform vec3 uRayCol,uCamR,uCamU,uCamF,uCamPos,uHi,uSh; uniform vec2 uSatCon;
uniform vec2 uLight; uniform float uFlare,uRayStr,uHaze,uBloom,uGrade,uVig,uGrain,uDepthOn;
uniform vec2 uRes; uniform float uTime,uFogDens;
uniform vec3 uSunDir,uSunCol,uFogColor,uZenith;
varying vec2 vUv;
const vec3 LW=vec3(0.299,0.587,0.114);
float linZ(float d){ return 2.0*Z_NEAR*Z_FAR/((Z_FAR+Z_NEAR)-(d*2.0-1.0)*(Z_FAR-Z_NEAR)); }
float ign(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); } // sin-free hash (Dave Hoskins)

void main(){
  float asp=uRes.x/uRes.y;
  vec3 c=texture2D(tDiffuse,vUv).rgb;
  c=clamp(c,0.0,1.0);
  vec2 q=vUv*2.0-1.0;
  vec3 ray=uCamR*q.x+uCamU*q.y+uCamF;
  vec3 rd=normalize(ray);
  if(uDepthOn>0.5 && uHaze>0.0){
    float d0=texture2D(tDepth,vUv).r, sd=-1.0;                           // metres along the view ray; -1 = sky
    if(d0<0.99999) sd=linZ(d0)*length(ray);
    else if(rd.y<-0.01&&uCamPos.y>0.0) sd=min(uCamPos.y/-rd.y,Z_FAR);   // open sea
    if(sd>0.0){
      // haze: aerial perspective of the mid range (fog has not got there yet) + warm in-scatter toward the sun
      float fogF=1.0-exp(-pow(sd*uFogDens,2.0)), far=1.0-exp(-sd*0.004);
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
