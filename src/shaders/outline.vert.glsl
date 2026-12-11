uniform float uSail,uWidth,uMode; varying vec3 vW;
void main(){
  vec3 p=position;
  if(uMode>0.5){ vec3 c=vec3(0.0,1.03,0.8); p=c+(p-c)*1.12; } else p+=normal*uWidth;   // sheet: scale in-plane; solid: push along smooth normal
  if(uSail>0.5) p=sailWarp(p);
  vec4 w=modelMatrix*vec4(p,1.0); vW=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}
