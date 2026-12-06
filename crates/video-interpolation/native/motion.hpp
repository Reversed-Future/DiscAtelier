#pragma once
// Pinned v4.6 graph: 327 = final backward flows to in0/in1, 332 = sigmoid
// visibility for in0. Invert midpoint motion before sampling at time t.
static const char motion_shader[] = R"glsl(#version 450
#extension GL_EXT_shader_16bit_storage : require
layout(binding=0) readonly buffer A { sfp a[]; };
layout(binding=1) readonly buffer B { sfp b[]; };
layout(binding=2) readonly buffer Flow { sfp flow[]; };
layout(binding=3) readonly buffer Mask { sfp mask[]; };
layout(binding=4) writeonly buffer Result { sfp dst[]; };
layout(push_constant) uniform parameter {
    int width; int height; int pitch; int plane; int stepFlow; int pack; float t;
} p;
vec4 vectors(int index) {
    int base=index*p.pack;
    int stepF=p.pack==4?1:p.stepFlow;
    return vec4(float(flow[base]),float(flow[base+stepF]),
                float(flow[base+2*stepF]),float(flow[base+3*stepF]));
}
vec3 loadColor(int i,bool first) {
    int s=p.plane;
    if(first) return vec3(float(a[i]),float(a[i+s]),float(a[i+2*s]));
    return vec3(float(b[i]),float(b[i+s]),float(b[i+2*s]));
}
vec3 sampleColor(vec2 uv,bool first) {
    uv=clamp(uv,vec2(0.),vec2(p.width-1,p.height-1));
    ivec2 q=ivec2(uv);
    int i=q.y*p.pitch+q.x;
    int dx=min(1,p.width-1-q.x),dy=min(1,p.height-1-q.y)*p.pitch;
    vec2 f=fract(uv);
    return mix(mix(loadColor(i,first),loadColor(i+dx,first),f.x),
               mix(loadColor(i+dy,first),loadColor(i+dx+dy,first),f.x),f.y);
}
void main() {
    ivec2 q=ivec2(gl_GlobalInvocationID.xy);
    if(q.x>=p.pitch || q.y>=((p.height+31)/32)*32) return;
    int i=q.y*p.pitch+q.x;
    vec3 color=vec3(0.);
    if(q.x<p.width && q.y<p.height) {
        vec4 v=vectors(i);
        vec2 center=vec2(q)+(.5-p.t)*(v.zw-v.xy);
        ivec2 m=ivec2(clamp(round(center),vec2(0.),vec2(p.width-1,p.height-1)));
        int j=m.y*p.pitch+m.x;
        v=vectors(j);
        float visible=clamp(float(mask[j]),0.,1.);
        float weight=visible*(1.-p.t);
        weight/=max(weight+(1.-visible)*p.t,1e-5);
        vec3 left=sampleColor(vec2(q)+2.*p.t*v.xy,true);
        vec3 right=sampleColor(vec2(q)+2.*(1.-p.t)*v.zw,false);
        color=mix(right,left,weight);
    }
    dst[i]=sfp(color.x);dst[i+p.plane]=sfp(color.y);dst[i+2*p.plane]=sfp(color.z);
}
)glsl";
