// Standalone GPU smoke test. Verify neutral and saturated constant blocks
// through the complete NCNN model, without reading or saving video frames.
#include "../native/engine.hpp"
#include <cstdlib>
#include <cassert>
#include <cstdio>
// Measure actual movement of a textured block against a static background.
// A held left frame or identical outputs cannot pass the centroid checks.
static bool translation(Engine &engine,RifeSlot &job) {
    job.depth=8;job.height=1080;job.factor=3;job.reuse=0;job.shared_motion=1;
    job.fraction[0]=0.25f; job.fraction[1]=0.75f;
    for(int shift:{0,24}) {
        auto *frame=shift?job.b:job.a;
        memset(frame,32,PIXELS); memset(frame+PIXELS,128,PIXELS/2);
        for(int y=430;y<650;y++) for(int x=800;x<1000;x++)
            frame[y*WIDTH+x+shift]=((x/15+y/15)&1)?220:160;
    }
    if(!engine.process(job)) return false;
    for(int i=0;i<2;i++) {
        double mass=0,moment=0;
        for(int y=400;y<680;y++) for(int x=740;x<1080;x++) {
            int value=std::max(0,(int)job.result[i][y*WIDTH+x]-40);
            moment+=x*value; mass+=value;
        }
        double target=899.5+24*job.fraction[i];
        printf("motion %.2f center %.2f expected %.2f\n",job.fraction[i],moment/mass,target);
        if(!mass || abs(moment/mass-target)>3.)return false;
    }
    return true;
}
static int check(int gpu) {
    Engine engine(gpu);
    if(!engine.init() || !engine.accelerated()) return 1;
    auto job=std::make_unique<RifeSlot>();
    const int patches[][3]={{63,102,240},{173,42,26},{32,240,118},{128,128,128}};
    for(int sw:{1920,2048,2560}) for(int depth:{8,10}) for(int height:{720,900,1080,1440}) {
        int sh=sw==2560?1440:1080,pixels=sw*sh;
        if(height>sh)continue;
        job->source_w=sw;job->source_h=sh;
        job->depth=depth; job->height=height; job->factor=3; job->reuse=0;
        assert(inference_width(job.get())==(height==sh?sw:height*16/9));
        job->fraction[0]=0.27f; job->fraction[1]=0.68f; job->shared_motion=1;
        for(int plane=0;plane<3;plane++) {
            int width=plane?sw/2:sw,rows=plane?sh/2:sh;
            int base=plane?pixels+(plane-1)*pixels/4:0;
            for(int y=0;y<rows;y++) for(int x=0;x<width;x++) {
                int p=base+y*width+x, v=patches[4*x/width][plane];
                if(depth==10) reinterpret_cast<uint16_t*>(job->a)[p]=4*v;
                else job->a[p]=(unsigned char)v;
            }
        }
        memcpy(job->b,job->a,CAPACITY);
        if(!engine.process(*job)) return 2;
        int worst=0;
        for(int plane=0;plane<3;plane++) for(int n=0;n<4;n++) {
            int width=plane?sw/2:sw,rows=plane?sh/2:sh;
            int base=plane?pixels+(plane-1)*pixels/4:0;
            int p=base+(rows/2)*width+(2*n+1)*width/8;
            for(int i=0;i<2;i++) {
                int value=depth==10?reinterpret_cast<uint16_t*>(job->result[i])[p]/4:job->result[i][p];
                worst=std::max(worst,abs(value-patches[n][plane]));
            }
        }
        printf("%dx%d %d bit %dp center error %d\n",sw,sh,depth,height,worst);
        if(worst>5) return 3;
    }
    job->source_w=WIDTH;job->source_h=HEIGHT;
    return translation(engine,*job)?0:5;
}

int main() {
    ncnn::create_gpu_instance();
    int gpu=ncnn::get_default_gpu_index();
    int status=gpu<0?4:check(gpu);
    ncnn::destroy_gpu_instance();
    return status;
}
