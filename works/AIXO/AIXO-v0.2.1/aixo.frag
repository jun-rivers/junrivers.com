precision highp float;
uniform vec2 resolution; uniform float time;
uniform float radius;
uniform float aperture;
uniform float innerWidth;
uniform float innerProfile;
uniform float outerWidth;
uniform float outerProfile;
uniform float luminosity;
uniform float grainDensity;
uniform float grainIntensity;
uniform float organic;
uniform float pulse;
uniform float speed;
uniform float opacity;
uniform float awake; uniform vec2 gaze;
// Radial field in units of the shorter canvas dimension.
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float eyeDistance(vec2 p,vec2 c,float z){
 vec2 q=p-c; vec2 axis=length(c)>.0001?normalize(c):vec2(1.,0.);
 float radial=dot(q,axis)/max(.55,z);
 return length(vec2(radial,dot(q,vec2(-axis.y,axis.x))));
}
void main(){
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float r=length(p), a=atan(p.y,p.x), t=time*speed;
 // Independent oscillations avoid a short repeating cycle. Silhouette stays circular.
 float breathing=pulse*(.6*sin(t*.83)+.4*sin(t*.47));
 float variation=organic*(sin(a*3.+t*.71)+.5*sin(a*7.-t*.43));
 float R=radius+breathing;
 // Project two apertures from a virtual sphere, with a smooth union during division.
 float yaw=gaze.x*awake, pitch=gaze.y*awake;
 float angle=awake*.51;
 vec3 e1=vec3(sin(yaw-angle)*cos(pitch),sin(pitch),cos(yaw-angle)*cos(pitch));
 vec3 e2=vec3(sin(yaw+angle)*cos(pitch),sin(pitch),cos(yaw+angle)*cos(pitch));
 vec2 c1=e1.xy*R,c2=e2.xy*R;
 float d1=eyeDistance(p,c1,e1.z),d2=eyeDistance(p,c2,e2.z);
 float k=.045*sin(awake*3.14159265);
 float h=max(k-abs(d1-d2),0.)/max(k,.00001);
 float d=min(d1,d2)-h*h*k*.25;
 float inner=exp(-pow(max(0.,d-aperture-breathing*.35-variation)/innerWidth,innerProfile)*3.2);
 float rim=exp(-pow(max(0.,R-r)/outerWidth,outerProfile)*3.0)*.72;
 float grain=(hash(floor(p*grainDensity)+vec2(floor(t*12.),0.))-.5)*grainIntensity;
 float v=clamp(.005+max(inner*luminosity,rim)+grain,0.,1.);
 float aa=1.2/min(resolution.x,resolution.y);
 float alpha=(1.-smoothstep(R-aa,R+aa,r))*opacity;
 gl_FragColor=vec4(vec3(v),alpha);
}