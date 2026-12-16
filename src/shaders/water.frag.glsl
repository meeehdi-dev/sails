uniform vec4 uWake[32]; uniform vec2 uOceanC,uBoatC,uRes,uNF,uNoiseOff; uniform sampler2D tUnder,tDepth;  // uNoiseOff: origin mod 16384 (see noise.glsl)
uniform mat4 projectionMatrix; uniform vec2 uSSRq; uniform float uSSR; uniform float uUnder; uniform float uTransp,uScatter,uCrest,uFacets,uRefr;
varying vec3 vW; varying vec2 vB; varying float vH; varying float vJ; varying vec3 vNs; varying float vCalm;
const vec3 DEEP=vec3(0.05,0.24,0.42), SHAL=vec3(0.16,0.62,0.68), CLEAR=vec3(0.42,0.88,0.80), FOAM=vec3(0.95,0.98,1.0), TEAL=vec3(0.55,0.92,0.88);
float eyeZ(float d){ float z=d*2.0-1.0; return 2.0*uNF.x*uNF.y/((uNF.y+uNF.x)-z*(uNF.y-uNF.x)); }
// one 4-point star per 0.5 m cell (power of two, so the integer cell offset co is exact) at a random offset; arm length clamped to 1.5..4 px; short random blink
float glitter(vec2 b,float px,float dens){  // b: LOCAL coords (precision), co: cell offset of the origin
  if(dens<=0.0) return 0.0;
  vec2 g=b/0.5, c=floor(g)+uNoiseOff/0.5; vec2 pt=0.3+0.4*vec2(hash(c+3.7),hash(c+9.1));
  float L=clamp(0.06,2.5*px,5.0*px), w=0.7*px; vec2 d=abs((fract(g)-pt)*0.5);
  float star=max(step(d.y,w)*step(d.x,L),step(d.x,w)*step(d.y,L));
  float on=step(fract(uTime*0.6+hash(c+1.3)),0.2+0.45*dens);                    // denser path = longer on-time
  return star*on*step(hash(c),dens);
}
// Rain ripples: one ring per cell (two grids) at a random spot, expanding and fading; hard-edged like the foam. p: noise coords.
// uTime*0.55 is an integer per 3600 s, so the cycle doesn't jump when uTime wraps.
float ripples(vec2 p,float px){
  float s=0.0;
  for(int L=0;L<2;L++){
    float cell=L==0?1.3:2.1;
    vec2 g=p/cell, c=floor(g)+float(L)*23.0, f=fract(g);
    float on=smoothstep(0.0,0.06,uRain*0.3-hash(c));
    float t=fract(uTime*0.55+hash(c+3.1));
    float d=length(f-(0.3+0.4*h22(c+7.7)))*cell, r=t*0.3*cell, w=max(0.02,px)*(1.0-0.4*t);
    float env=smoothstep(0.0,0.12,t)*(1.0-smoothstep(0.35,0.95,t)); // fade in, then out over most of the life: no pop
    s=max(s,on*env*max(step(abs(d-r),w),step(abs(d-r*0.55),w*0.8)*smoothstep(0.2,0.4,t)));
  }
  return s;
}
// foam mask in 0..1: foam shows where tex < amount. Warped fbm clumps + round bubbles (voronoi F1, low at cell centres),
// so low amounts give scattered rounded specks and high amounts fill in, leaving round holes; no thin cell-edge lines.
float foamTex(vec2 p){
  vec2 w=p+(vec2(fbm3(p*0.4+uTime*0.03),fbm3(p*0.4+5.2-uTime*0.03))-0.5)*1.6;
  float bub=voro(w*2.6,uTime*0.4).x;                                             // 0 at a bubble centre, ~0.7 at the edges
  return clamp(fbm3(w*1.3+uTime*0.05)*0.65+bub*0.5-0.05,0.0,1.0);
}
const float SSRMAXD=60.0;
// screen-space march along view-space ray Rv from view-space p0; true on a hit (huv: hit uv, hitT: distance, hd: depth gap at the hit)
bool ssrMarch(vec3 p0,vec3 Rv,out vec2 huv,out float hitT,out float hd){
  float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  float t=0.4*(0.6+0.8*jit), tp=0.0, st=0.4; hitT=-1.0; huv=vec2(0.0); hd=0.0;
  for(int i=0;i<24;i++){
    if(float(i)>=uSSRq.x) break;
    vec3 p=p0+Rv*t; if(p.z>-uNF.x) break;
    vec4 cl=projectionMatrix*vec4(p,1.0); vec2 u2=cl.xy/cl.w*0.5+0.5;
    if(u2.x<0.0||u2.x>1.0||u2.y<0.0||u2.y>1.0) break;
    float diff=-p.z-eyeZ(texture2D(tDepth,u2).r);
    if(diff>0.0&&diff<max(0.5,0.08*-p.z)){
      float lo=tp, hi=t;                                                       // binary refinement between the last miss and this hit
      for(int k=0;k<4;k++){
        float mid=0.5*(lo+hi); vec3 pm=p0+Rv*mid; vec4 cm=projectionMatrix*vec4(pm,1.0); vec2 um=cm.xy/cm.w*0.5+0.5;
        if(-pm.z-eyeZ(texture2D(tDepth,um).r)>0.0) hi=mid; else lo=mid;
      }
      vec3 ph=p0+Rv*hi; vec4 ch=projectionMatrix*vec4(ph,1.0); huv=ch.xy/ch.w*0.5+0.5;
      hd=-ph.z-eyeZ(texture2D(tDepth,huv).r); hitT=hi; break;
    }
    tp=t; st*=uSSRq.y; t+=st;
    if(t>SSRMAXD) break;
  }
  return hitT>0.0;
}
float crestAmt(vec2 nb){
  return uCrest*(pow(smoothstep(0.95,0.45,vJ),2.0)*1.1+smoothstep(0.6,1.1,vH)*0.25)*smoothstep(0.3,0.65,vH)
          *smoothstep(0.4,0.7,fbm3(nb*0.12+vec2(uTime*0.02,0.0)))*smoothstep(0.4,0.8,vCalm);                  // patchy: not every crest breaks
}
// wake: uWake is a polyline (see main for the lane/arm legend); returns wz: 3 lane/arm core, 2 arm fringe, 1 teal lace, 0 none
float wakeZ(vec2 wp,vec2 nb,float tex){
  float wz=0.0, e=9.0, a=1.0, sp=0.0;
  for(int i=0;i<31;i++){
    vec4 p0=uWake[i], p1=uWake[i+1];
    if(p0.z<=0.0||p1.z<=0.0) continue;
    vec2 ab=p1.xy-p0.xy; float L2=dot(ab,ab);
    if(L2>16.0) continue;                                                  // gap (stopped, teleported): don't bridge it
    float h=clamp(dot(wp-p0.xy,ab)/max(L2,1e-4),0.0,1.0);
    float ai=1.0-mix(p0.z,p1.z,h), si=mix(p0.w,p1.w,h);                   // age 0 (bow) -> 1, speed / max
    float hw=(0.25+2.0*sqrt(ai)+1.6*ai)*(0.5+0.6*si);                       // half-width: hull-wide by the stern, ~4.5 m at the end
    float ei=length(wp-mix(p0.xy,p1.xy,h))/hw;
    if(ei<e){ e=ei; a=ai; sp=si; }
  }
  if(e<1.3){
    e=max(e+(fbm3(nb*0.55+vec2(uTime*0.04,-uTime*0.03))-0.5)*(0.15+0.25*a),0.0);  // wobble the edges; 0 on the track, 1 on the V's edge
    float s=min(sp*2.33,1.0)*(1.0-a);                                      // strength saturates at 3 m/s, fades with age
    float arm=1.0-smoothstep(0.08,0.22+0.15*a,abs(e-0.85));                 // the two bright edges of the V
    float lane=(1.0-smoothstep(0.15,0.4,e))*smoothstep(0.02,0.08,a);        // churned water behind the stern
    if(tex<s*max(arm*(0.72-0.25*a),lane*(0.58-0.3*a))) wz=3.0;
    else if(tex<s*arm*0.85) wz=2.0;
    else if(e<1.0 && tex<s*0.38*(1.0-e*0.4)) wz=1.0;
  }
  return wz;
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
  if(!gl_FrontFacing){                                                            // seen from below: Snell's window + total internal reflection
    vec3 Vd=-V;
    float cw=dot(Vd,N);                                                           // cos of the angle from the (downward) normal
    vec3 A=refract(Vd,-N,1.33);                                                   // water -> air; zero vector = total internal reflection
    bool inWin=dot(A,A)>0.0;
    vec3 sunT=uSunCol/max(max(uSunCol.r,max(uSunCol.g,uSunCol.b)),0.001);
    float pxw=max(fwidth(vB.x),fwidth(vB.y));
    vec3 col;
    if(inWin){
      col=mix(uFogColor,uZenith,smoothstep(0.0,0.8,A.y))*1.1;
      float ds=dot(A,uSunDir), dm=dot(A,uMoonDir);
      col+=sunT*smoothstep(0.0,0.4,max(uSunCol.r,max(uSunCol.g,uSunCol.b)))*(step(0.9985,ds)*2.0+pow(max(ds,0.0),64.0)*0.5);
      col+=vec3(0.85,0.92,1.0)*smoothstep(0.0,0.4,max(uMoonCol.r,max(uMoonCol.g,uMoonCol.b)))*(step(0.9992,dm)*1.5);
      col+=uSparkle*sunT*glitter(vB,pxw,smoothstep(0.97,0.995,ds))*2.0;
      if(uUnder>0.5){                                                             // things above the surface, bent by the waves
        vec2 uv=gl_FragCoord.xy/uRes, nv=(mat3(viewMatrix)*(N-vec3(0.0,1.0,0.0))).xy;
        vec2 uv2=clamp(uv+nv*uRefr*0.3,0.002,0.998);
        float sd=texture2D(tDepth,uv2).r;
        if(sd<1.0 && eyeZ(sd)>-(viewMatrix*vec4(vW,1.0)).z) col=texture2D(tUnder,uv2).rgb;
      }
    } else {
      vec3 R=reflect(Vd,-N);                                                      // points down
      vec3 lightU=uAmbient+uSunCol*0.15+uMoonCol*0.1;
      col=DEEP*lightU*0.8*(0.5+0.5*smoothstep(-1.0,-0.2,R.y));                    // deeper straight down
      if(uUnder>0.5 && uSSR>0.0){
        vec3 Rv=normalize(mat3(viewMatrix)*R), p0=(viewMatrix*vec4(vW,1.0)).xyz;
        vec2 huv; float hitT, hd;
        if(Rv.z<-0.02 && ssrMarch(p0,Rv,huv,hitT,hd)){
          float conf=smoothstep(0.0,0.08,min(min(huv.x,1.0-huv.x),min(huv.y,1.0-huv.y)))*(1.0-smoothstep(0.45,1.0,hitT/SSRMAXD));
          col=mix(col,texture2D(tUnder,huv).rgb,conf);
        }
      }
    }
    // thin bright fringe at the window edge; the three channels use slightly different critical angles
    vec3 fr3=1.0-smoothstep(0.0,0.025,abs(cw-0.659+vec3(0.012,0.0,-0.012)));
    col+=fr3*0.6*mix(uFogColor,uZenith,0.5);
    // foam seen from below: crest foam + boat wake as soft light patches
    float tex=foamTex(nb);
    float fm=max(step(tex,crestAmt(nb)),step(0.5,wakeZ(vW.xz,nb,tex)));
    col=mix(col,FOAM*(uAmbient+uSunCol*0.5+uMoonCol*0.4+0.15),fm*0.4*(0.7+0.3*fbm3(nb*0.7+uTime*0.1)));
    gl_FragColor=vec4(col,1.0);
    return;
  }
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
  // ---- screen-space reflection of the scene (boat, islands, clouds...) over the sky tint; a miss keeps the tint ----
  float ssrW=(step(0.03,fr)+step(0.12,fr)+step(0.3,fr))/3.0*0.8*min(uSSR,1.5);
  if(uSSR>0.0 && uUnder>0.5 && ssrW>0.0){
    vec3 Nr=normalize(mix(vec3(0.0,1.0,0.0),N,0.5)+vec3(pn.x,0.0,pn.y)*0.18);     // flattened normal + ripple wobble: a coherent mirror
    vec3 Rv=normalize(mat3(viewMatrix)*reflect(-V,Nr)), p0=(viewMatrix*vec4(vW,1.0)).xyz;
    vec2 huv; float hitT, hd;
    if(Rv.z<-0.02 && ssrMarch(p0,Rv,huv,hitT,hd)){
        float conf=smoothstep(0.0,0.08,min(min(huv.x,1.0-huv.x),min(huv.y,1.0-huv.y)))     // screen edge
                  *(1.0-smoothstep(0.45,1.0,hitT/SSRMAXD))                                    // ray length
                  *(1.0-smoothstep(0.4,1.0,abs(hd)/max(0.5,0.08*hitT)));                   // hit confidence
        conf=(step(0.15,conf)+step(0.5,conf)+step(0.8,conf))/3.0;                          // cel bands
        vec3 hc=texture2D(tUnder,huv).rgb*mix(vec3(1.0),alb*1.6,0.2);
        col=mix(col,hc,conf*ssrW);
    }
  }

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
  vec2 fwx=fwidth(vW.xz);                                                          // far-sea footprint, taken before the discard
  // a low sun is dim but its glitter road should still pop, so sparkles use a boosted sun factor
  col+=uSparkle*(mix(sunT,vec3(1.0),0.45)*smoothstep(0.0,0.12,max(uSunCol.r,max(uSunCol.g,uSunCol.b)))*(glitter(vB,pxw,smoothstep(0.87,0.98,ss)*mix(0.9,0.35,smoothstep(0.3,0.8,uSunDir.y)))+step(0.9998,ss)*0.7)*3.0*shd.x
                +vec3(0.8,0.9,1.0)*moonK*1.6*shd.y*glitter(vB,pxw,pow(smoothstep(0.9,0.998,sm),2.0)*0.7));

  // ---- foam (all hard-edged, broken up by the bubble texture) ----
  float tex=foamTex(nb);
  // crest: lace where the surface folds (Jacobian) near the top; solid-ish caps only on the sharpest folds
  // amount rises steeply toward the fold, so the crest core goes solid and only its fringe is lace
  float cf=crestAmt(nb);
  float foam=step(tex,cf);
  // shoreline / hull intersection: a thin solid lip plus one sparse lace ring that rolls in; kept narrow so gentle shelves don't turn white
  float sh=clamp(1.0-th0/0.35,0.0,1.0);
  float ring=step(0.75,sin(th0*14.0-uTime*1.2));
  float notHull=step(3.0,length(vW.xz-uBoatC));                            // no shore foam outlining the boat's hull
  foam=max(foam,(step(th0,0.35)*step(tex,sh*(0.15+0.35*ring))+step(th0,0.06))*notHull);
  vec3 foamCol=FOAM;
  // wake: uWake is a polyline (oldest first, live bow point last). Each segment is a ribbon whose half-width grows with age,
  // so the foam starts as a thin line at the stem and spreads into a V. Bright arms on the V's edges, churned stern lane in
  // the middle, sparse teal lace between. wz: 3 lane/arm core, 2 arm fringe, 1 teal lace.
  // The pixel takes the segment where it is relatively closest (min d/half-width): one smooth envelope, no per-segment caps.
  float wz=wakeZ(vW.xz,nb,tex);
  if(wz>0.0){ foam=1.0; foamCol=wz==1.0?TEAL:FOAM; }
  // foam is lit without the facing term so back-lit crests stay white instead of going muddy
  col=mix(col,foamCol*(uAmbient+uSunCol*0.85+uMoonCol*0.7+lamp)*0.85,foam);

  // rain ripples (not on low quality, which has no under pass)
  if(uRain>0.01 && uUnder>0.5){
    float rd=length(cameraPosition-vW);
    col=mix(col,FOAM*(uAmbient+uSunCol*0.5+uMoonCol*0.4)*0.85,ripples(nb,pxw)*0.42*(1.0-smoothstep(25.0,60.0,rd)));
  }

  // hide the plane edge: blend into the flat far ring's colour, then fog as usual
  float eo=length(vW.xz-uOceanC);
  if(eo>199.0) discard;
  if(eo>150.0) col=mix(col,farSea(vW,nb,max(fwx.x,fwx.y)),smoothstep(150.0,190.0,eo));
  float f=1.0-exp(-pow(length(cameraPosition-vW)*uFogDens,2.0));
  gl_FragColor=vec4(mix(col,uFogColor,f),1.0);
}
