uniform vec4 uWake[32]; uniform vec2 uOceanC,uBoatC,uRes,uNF,uNoiseOff; uniform sampler2D tUnder,tDepth;  // uNoiseOff: origin mod 16384 (see noise.glsl)
uniform float uUnder; uniform float uTransp,uScatter,uSparkle,uCrest,uFacets,uRefr;
varying vec3 vW; varying vec2 vB; varying float vH; varying float vJ; varying vec3 vNs; varying float vCalm;
const vec3 DEEP=vec3(0.05,0.24,0.42), SHAL=vec3(0.16,0.62,0.68), CLEAR=vec3(0.42,0.88,0.80), FOAM=vec3(0.95,0.98,1.0), TEAL=vec3(0.55,0.92,0.88);
float eyeZ(float d){ float z=d*2.0-1.0; return 2.0*uNF.x*uNF.y/((uNF.y+uNF.x)-z*(uNF.y-uNF.x)); }
// lace mask in 0..1: domain-warped voronoi cell edges (0 on edges) + fbm breakup. Foam shows where tex < amount,
// so low amounts give thin lace lines and high amounts fill the cells, leaving holes.
// one 4-point star per 0.5 m cell (power of two, so the integer cell offset co is exact) at a random offset; arm length clamped to 1.5..4 px; short random blink
float glitter(vec2 b,float px,float dens){  // b: LOCAL coords (precision), co: cell offset of the origin
  if(dens<=0.0) return 0.0;
  vec2 g=b/0.5, c=floor(g)+uNoiseOff/0.5; vec2 pt=0.3+0.4*vec2(hash(c+3.7),hash(c+9.1));
  float L=clamp(0.06,2.5*px,5.0*px), w=0.7*px; vec2 d=abs((fract(g)-pt)*0.5);
  float star=max(step(d.y,w)*step(d.x,L),step(d.x,w)*step(d.y,L));
  float on=step(fract(uTime*0.6+hash(c+1.3)),0.2+0.45*dens);                    // denser path = longer on-time
  return star*on*step(hash(c),dens);
}
float foamTex(vec2 p){
  vec2 w=p*1.9+(vec2(fbm3(p*0.4+uTime*0.03),fbm3(p*0.4+5.2-uTime*0.03))-0.5)*2.4;
  vec2 v=voro(w,uTime*0.4);
  return clamp((v.y-v.x)*1.5,0.0,1.0)*0.75+fbm3(p*1.6+uTime*0.05)*0.25;
}
void main(){
  vec2 nb=vB+uNoiseOff;                                                           // noise coordinates, continuous across rebases
  vec3 Nf=normalize(cross(dFdx(vW),dFdy(vW))); if(Nf.y<0.0) Nf=-Nf;                // faceted normal
  vec3 N=normalize(mix(normalize(vNs),Nf,uFacets));
  // two scrolling fbm layers perturb the normal so the light bands break up organically
  vec2 q1=nb*0.33+vec2(uTime*0.07,uTime*0.03), q2=nb*0.8-vec2(uTime*0.05,uTime*0.09);
  vec2 pn=(vec2(fbm3(q1),fbm3(q1+31.7))-0.5)*0.55+(vec2(fbm3(q2),fbm3(q2+17.3))-0.5)*0.35;
  N=normalize(N+vec3(pn.x,0.0,pn.y));
  vec3 V=normalize(cameraPosition-vW);
  vec3 lamp=lampLight(vW,vec3(0.0,0.6,0.0)+N*0.4)*1.8;   // water is dark: boosted; a mostly-up normal keeps the pool smooth over the facets
  float shW=shadowAt(vW,vec3(0.0,1.0,0.0)); vec2 shd=shadowTerms(shW);
  vec3 lit=(uAmbient+uSunCol*tb(dot(N,uSunDir))*shd.x+uMoonCol*tb(dot(N,uMoonDir))*shd.y)*0.8+lamp;

  // ---- thickness from the under pass ----
  // uUnder=0 (low quality): no under pass, so the water is opaque deep water and has no shore foam (th0 huge)
  float th0=99.0, th=99.0; vec3 refr=vec3(0.0);
  if(uUnder>0.5){
    vec2 uv=gl_FragCoord.xy/uRes;                                   // uRes = full-res size; the under RT may be half-res
    float wd=-(viewMatrix*vec4(vW,1.0)).z;
    th0=max(eyeZ(texture2D(tDepth,uv).r)-wd,0.0);
    vec2 nv=(mat3(viewMatrix)*N).xy;
    vec2 uv2=clamp(uv+nv*uRefr*0.05*clamp(th0,0.0,1.5),0.002,0.998);
    float d2=eyeZ(texture2D(tDepth,uv2).r);
    if(d2<wd) uv2=uv;                                               // offset sample is in front of the water: reject
    th=max(eyeZ(texture2D(tDepth,uv2).r)-wd,0.0);
    refr=texture2D(tUnder,uv2).rgb;
  }

  // ---- absorption in 4 toon bands ----
  float b=(step(0.8,th)+step(2.2,th)+step(4.5,th)+step(8.0,th))*uTransp+4.0*(1.0-uTransp), bk=b/4.0;
  float hb=floor(clamp(vH*0.5+0.5,0.0,1.0)*4.0)/4.0;
  vec3 alb=mix(mix(CLEAR,DEEP,bk),SHAL,hb*(0.15+0.75*bk));
  vec3 col=alb*lit;
  float alpha=0.75*(1.0-bk)*uTransp;
  col=mix(col,refr*mix(vec3(1.0),alb*1.5,0.5),alpha);

  // ---- sky reflection (toon, grazing = stronger), on top of the refracted color ----
  vec3 R=reflect(-V,N); float ry=max(R.y,0.0);
  vec3 skyc=mix(uFogColor,uZenith,step(0.12,ry)*0.5+step(0.45,ry)*0.5);
  float fr=pow(1.0-max(dot(N,V),0.0),3.0);
  col=mix(col,skyc*0.9,(step(0.1,fr)+step(0.28,fr)+step(0.55,fr))/3.0*0.55);

  col*=1.0-0.25*(1.0-shW);                                                       // shadowed water reads as a darker patch

  // ---- light shining through thin wave faces (stylized subsurface): two hard bands just under the crest ----
  float sunK=smoothstep(0.0,0.4,max(uSunCol.r,max(uSunCol.g,uSunCol.b)));
  float moonK=smoothstep(0.0,0.4,max(uMoonCol.r,max(uMoonCol.g,uMoonCol.b)));
  // Uses the real wave geometry (smooth normal vNs, height vH), not the noisy shading normal:
  // light passes through the steep face turned toward the camera, in the top part of the wave.
  vec2 vh=normalize(V.xz+1e-4);
  float face=smoothstep(0.08,0.16,dot(vNs.xz,vh));                               // steep camera-side slope only
  float tip=smoothstep(0.3,0.45,vH)*(1.0-smoothstep(0.85,1.0,vH));               // a stripe below the crest line
  float graze=1.0-smoothstep(0.12,0.3,V.y);                                      // light only reaches the eye through waves seen side-on
  float thin=face*tip*graze*(0.75+0.25*fbm3(nb*0.5+uTime*0.1))                         // organic breakup of the band edge
            *smoothstep(0.3,0.7,vCalm)                                             // calm water: no light through ripples
            *(1.0-smoothstep(45.0,80.0,length(cameraPosition-vW)));             // far crests would merge into flat strips
  vec3 sunT=uSunCol/max(max(uSunCol.r,max(uSunCol.g,uSunCol.b)),0.001);
  // back-lit: the sun is behind the wave as seen from the camera (horizontal directions, so a low sun works)
  float sBack=pow(clamp(dot(-vh,normalize(uSunDir.xz+1e-4)),0.0,1.0),3.0)*step(-0.1,uSunDir.y);
  float sT=sBack*thin*shd.x;
  vec3 sCol=mix(vec3(0.1,0.75,0.55),sunT,0.3)*step(0.3,sT)
           +(mix(vec3(0.5,1.0,0.8),sunT,0.3)-mix(vec3(0.1,0.75,0.55),sunT,0.3))*step(0.6,sT);
  float mT=pow(clamp(dot(-vh,normalize(uMoonDir.xz+1e-4)),0.0,1.0),3.0)*thin*shd.y;
  vec3 mCol=vec3(0.25,0.55,0.75)*step(0.35,mT)+vec3(0.2,0.3,0.3)*step(0.65,mT);
  vec3 dl=uLampPos-vW; float ld=length(dl);
  float lT=clamp(dot(-vh,normalize(dl.xz+1e-4)),0.0,1.0)*thin;
  float lW=lampWin(ld)*(lT>0.3?lampShadow(vW,vec3(0.0,1.0,0.0)):1.0);                  // smooth falloff + the lamp's shadow
  vec3 lCol=uLampCol*vec3(0.9,0.6,0.3);
  // replace (not add) so the glow reads as saturated light through the water, not a pale wash; mask the backlit stripe
  float sMask=step(0.3,sT)*sunK, mMask=step(0.35,mT)*moonK*0.45, lMask=smoothstep(0.3,0.5,lT)*0.7*clamp(lW,0.0,1.0);
  col=mix(col,sCol*1.15,clamp(sMask*uScatter*0.85,0.0,1.0));
  col=mix(col,mCol,clamp(mMask*uScatter,0.0,1.0));
  col=mix(col,lCol*1.6+col*0.3,clamp(lMask*uScatter,0.0,1.0)*step(0.01,max(uLampCol.r,uLampCol.g)));

  // ---- glitter: tiny 4-point stars on a world grid, dense near the sun/moon reflection path ----
  float ss=dot(N,normalize(uSunDir+V)), sm=dot(N,normalize(uMoonDir+V));
  float pxw=max(fwidth(vB.x),fwidth(vB.y));
  // a low sun is dim but its glitter road should still pop, so sparkles use a boosted sun factor
  col+=uSparkle*(mix(sunT,vec3(1.0),0.45)*smoothstep(0.0,0.12,max(uSunCol.r,max(uSunCol.g,uSunCol.b)))*(glitter(vB,pxw,smoothstep(0.87,0.98,ss)*mix(0.9,0.35,smoothstep(0.3,0.8,uSunDir.y)))+step(0.9998,ss)*0.7)*3.0*shd.x
                +vec3(0.8,0.9,1.0)*moonK*1.6*shd.y*glitter(vB,pxw,pow(smoothstep(0.9,0.998,sm),2.0)*0.7));

  // ---- foam (all hard-edged, broken up by the bubble texture) ----
  float tex=foamTex(nb);
  // crest: lace where the surface folds (Jacobian) near the top; solid-ish caps only on the sharpest folds
  // amount rises steeply toward the fold, so the crest core goes solid and only its fringe is lace
  float cf=uCrest*(pow(smoothstep(0.95,0.45,vJ),2.0)*1.1+smoothstep(0.6,1.1,vH)*0.25)*smoothstep(0.3,0.65,vH)
          *smoothstep(0.4,0.7,fbm3(nb*0.12+vec2(uTime*0.02,0.0)))*smoothstep(0.4,0.8,vCalm);                  // patchy: not every crest breaks
  float foam=step(tex,cf);
  // shoreline / hull intersection: a thin solid lip plus one sparse lace ring that rolls in; kept narrow so gentle shelves don't turn white
  float sh=clamp(1.0-th0/0.35,0.0,1.0);
  float ring=step(0.75,sin(th0*14.0-uTime*1.2));
  float notHull=step(3.0,length(vW.xz-uBoatC));                            // no shore foam outlining the boat's hull
  foam=max(foam,(step(th0,0.35)*step(tex,sh*(0.15+0.35*ring))+step(th0,0.06))*notHull);
  vec3 foamCol=FOAM;
  float wz=0.0;                                                             // wake: 3 core, 2 edge ring, 1 outer
  float dWarp=(fbm3(nb*0.55+vec2(uTime*0.04,-uTime*0.03))-0.5)*1.4;          // bends the distance field so blobs aren't circles
  for(int i=0;i<32;i++){
    vec4 w=uWake[i];
    if(w.z>0.0){
      float a=1.0-w.z;
      float g=1.0-pow(1.0-clamp(a*10.0,0.0,1.0),3.0);                     // birth: ease-out over the first 10% of life (~0.8 s)
      float wide=0.55+0.9*w.w;                                             // w.w = speed/max: slow = narrow lane, full speed = wide
      float rc=(0.9+1.5*a)*(0.35+0.65*g)*wide, ro=rc*1.8, s=w.z*min(w.w*2.33,1.0)*(0.25+0.75*g);  // strength saturates at 3 m/s; grows from thin lace into a filled blob
      float d=max(length(vW.xz-w.xy)+dWarp*(0.4+0.6*g),0.0);
      if(d<ro+0.2){
        float e=d/ro;                                              // 0 at the trail point, 1 at the outer edge
        if(d<rc && tex<s*(0.9-0.5*a)) wz=max(wz,3.0);             // core dissolves into lace with age
        else if(abs(d-ro)<0.25 && tex<s*0.5) wz=max(wz,2.0);
        else if(d<ro && tex<s*0.35*(1.0-e*0.5)) wz=max(wz,1.0);
      }
    }
  }
  if(wz>0.0){ foam=1.0; foamCol=wz==1.0?TEAL:FOAM; }
  // foam is lit without the facing term so back-lit crests stay white instead of going muddy
  col=mix(col,foamCol*(uAmbient+uSunCol*0.85+uMoonCol*0.7+lamp)*0.85,foam);

  // fog + hide the plane edge
  float f=1.0-exp(-pow(length(cameraPosition-vW)*uFogDens,2.0));
  f=max(f,smoothstep(150.0,195.0,length(vW.xz-uOceanC)));
  gl_FragColor=vec4(mix(col,uFogColor,f),1.0);
}
