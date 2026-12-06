#pragma once
#include <numeric>
#include "cadence.h"
#include "preload_limits.h"

// Six deterministic scenes generated in memory. Include conversion and
// reconstruction in the budget so the recommendation reflects worker cost.
static void pattern(unsigned char *frame,int kind,int n,int sw,int sh) {
    for(int y=0;y<sh;++y) for(int x=0;x<sw;++x) {
        int p=0;
        switch(kind) {
            case 0: p=90; break;
            case 1: p=((x+n*5)/48+y/36)%2?190:30; break;
            case 2: p=abs(x-((n*91)%sw))<80 && y>200 && y<900?230:25; break;
            case 3: p=((x+y+n*2)/3)%2?220:32; break;
            case 4: p=n%2?(y<sh/2?32:200):(x<sw/2?220:60); break;
            default:p=n%2?235:16; break;
        }
        frame[y*sw+x]=(unsigned char)p;
    }
}

static int benchmark() {
    int gpu=ncnn::get_default_gpu_index();
    if(gpu<0 || !ncnn::get_gpu_device(gpu))return 3;
    Engine engine(gpu);
    if(!engine.init())return 4;
    auto job=std::make_unique<RifeSlot>();
    for(int sh:{1080,1440}) for(int h:{1440,1080,900,720}) {
        if(h>sh) continue;
        const int sw=sh*16/9;
        if(!engine.warm(*job,h,10) || !engine.warm(*job,h,8))return 8;
        job->source_w=sw; job->source_h=sh;
        memset(job->a+sw*sh,128,sw*sh/2);
        memset(job->b+sw*sh,128,sw*sh/2);
        for(int code:{2,3,4,5,6,7}) {
            std::vector<double> times;
            pattern(job->a,0,0,sw,sh);
            int pairs=0,bytes=0;
            int64_t span=0;
            double fill_ms=0;
            int prev=-2;
            // Two seconds of 24 Hz source intervals. Count only actual jobs.
            for(int i=0;i<48;++i) {
                int64_t left=i*1000000LL/24,right=(i+1)*1000000LL/24;
                auto plan=cadence(code,left,right);
                bool filling=fixed_fps(code) && !preload_full(span,pairs,bytes,frame_bytes(sw,sh,8));
                if(filling)span=right;
                if(plan.count==1)continue;
                job->reuse=prev+1==i;
                if(!job->reuse)pattern(job->a,i/8,i,sw,sh);
                pattern(job->b,i/8,i+1,sw,sh);
                job->pts=left; job->next_pts=right;
                job->factor=plan.count;
                job->shared_motion=fixed_fps(code) && plan.count>2;
                for(int j=1;j<plan.count;++j)
                    job->fraction[j-1]=fixed_fps(code)?(float)(plan.date[j]-left)/(right-left):(float)j/plan.count;
                if(!engine.process(*job))return 6;
                prev=i;
                times.push_back(job->total_ms);
                if(i<7 && (job->result[0][0]<75 || job->result[0][0]>110))return 8;
                if(filling) {
                    ++pairs;
                    bytes+=(plan.count-1)*frame_bytes(sw,sh,8);
                    fill_ms+=job->total_ms;
                }
            }
            std::sort(times.begin(),times.end());
            int fps=fixed_fps(code);
            printf("%d,%d,%d,%.3f,%.3f,%d,%.3f,%.3f\n",sh,h,fps?fps:code,
                   std::accumulate(times.begin(),times.end(),0.)/times.size(),
                   times[(times.size()*95+99)/100-1],(int)times.size(),
                   fps?std::max(span/1000.,fill_ms):0.,fps?span/1000.:0.);
        }
    }
    return 0;
}
