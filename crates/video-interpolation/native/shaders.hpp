#pragma once
// Both shaders operate on tightly packed limited-range HD and 2K I420/I0AL.
// Network tensors are planar RGB, padded to 32 and stored in FP16.
static const char input_shader[] = R"glsl(#version 450
#extension GL_EXT_shader_16bit_storage : require
layout(binding=0) readonly buffer Src { uint src[]; };
layout(binding=1) writeonly buffer Dst { sfp dst[]; };
layout(push_constant) uniform parameter { int w; int h; int pitch; int plane; int depth; int sw; int sh; } p;
float sampleAt(int i) {
    if(p.depth==8) return float((src[i/4] >> (8*(i%4))) & 255u);
    return float((src[i/2] >> (16*(i%2))) & 1023u)*0.25;
}
vec3 rgb(ivec2 q) {
    int c=(q.y/2)*(p.sw/2)+q.x/2;
    float y=(sampleAt(q.y*p.sw+q.x)-16.)/219.;
    float u=(sampleAt(p.sw*p.sh+c)-128.)/224.;
    float v=(sampleAt(p.sw*p.sh*5/4+c)-128.)/224.;
    return clamp(vec3(y+1.5748*v,y-.187324*u-.468124*v,y+1.8556*u),0.,1.);
}
void main() {
    ivec2 q=ivec2(gl_GlobalInvocationID.xy);
    if(q.x>=p.pitch || q.y>=((p.h+31)/32)*32) return;
    vec3 col=vec3(0.);
    if(p.w==p.sw && p.h==p.sh && q.y<p.h) {
        col=rgb(q);
    } else if(q.x<p.w && q.y<p.h) {
        vec2 uv=(vec2(q)+.5)*vec2(p.sw,p.sh)/vec2(p.w,p.h)-.5;
        ivec2 a=clamp(ivec2(floor(uv)),ivec2(0),ivec2(p.sw-1,p.sh-1));
        ivec2 b=min(a+1,ivec2(p.sw-1,p.sh-1));
        vec2 f=fract(uv);
        col=mix(mix(rgb(a),rgb(ivec2(b.x,a.y)),f.x),
                mix(rgb(ivec2(a.x,b.y)),rgb(b),f.x),f.y);
    }
    int i=q.y*p.pitch+q.x;
    dst[i]=sfp(col.r); dst[i+p.plane]=sfp(col.g); dst[i+2*p.plane]=sfp(col.b);
}
)glsl";

static const char output_shader[] = R"glsl(#version 450
#extension GL_EXT_shader_16bit_storage : require
#extension GL_EXT_shader_8bit_storage : require
layout(binding=0) readonly buffer Src { sfp src[]; };
layout(binding=1) writeonly buffer Dst { uint8_t dst[]; };
layout(push_constant) uniform parameter { int w; int h; int pitch; int plane; int depth; int sw; int sh; } p;
vec3 rgb(ivec2 q) {
    int i=q.y*p.pitch+q.x;
    return vec3(float(src[i]),float(src[i+p.plane]),float(src[i+2*p.plane]));
}
vec3 resized(ivec2 q) {
    if(p.w==p.sw && p.h==p.sh) return clamp(rgb(q),0.,1.);
    vec2 uv=clamp((vec2(q)+.5)*vec2(p.w,p.h)/vec2(p.sw,p.sh)-.5,vec2(0.),vec2(p.w-1,p.h-1));
    ivec2 a=ivec2(uv), b=min(a+1,ivec2(p.w-1,p.h-1));
    vec2 f=fract(uv);
    return clamp(mix(mix(rgb(a),rgb(ivec2(b.x,a.y)),f.x),
                     mix(rgb(ivec2(a.x,b.y)),rgb(b),f.x),f.y),0.,1.);
}
void storeAt(int i,float v) {
    if(p.depth==8) dst[i]=uint8_t(uint(round(v)));
    else {
        uint n=uint(round(v*4.));
        dst[2*i]=uint8_t(n&255u); dst[2*i+1]=uint8_t(n>>8);
    }
}
void main() {
    ivec2 c=ivec2(gl_GlobalInvocationID.xy);
    if(c.x>=p.sw/2 || c.y>=p.sh/2) return;
    vec3 sum=vec3(0.);
    for(int y=0;y<2;y++) for(int x=0;x<2;x++) {
        ivec2 q=c*2+ivec2(x,y);
        vec3 col=resized(q);
        sum+=col;
        storeAt(q.y*p.sw+q.x,16.+219.*dot(col,vec3(.2126,.7152,.0722)));
    }
    int i=c.y*(p.sw/2)+c.x;
    storeAt(p.sw*p.sh+i,128.+56.*dot(sum,vec3(-.114572,-.385428,.5)));
    storeAt(p.sw*p.sh*5/4+i,128.+56.*dot(sum,vec3(.5,-.454153,-.045847)));
}
)glsl";
