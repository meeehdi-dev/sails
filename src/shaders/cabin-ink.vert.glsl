uniform float uWidth;
void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position+normalize(normal)*uWidth,1.0); }
