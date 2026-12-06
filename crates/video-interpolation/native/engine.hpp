#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include "slot.h"
#include "conversion.hpp"
#include "rife.h"
#include <chrono>
#include <cstdio>
#include <memory>
using Clock = std::chrono::steady_clock;
static double elapsed(Clock::time_point t) {
    return std::chrono::duration<double, std::milli>(Clock::now()-t).count();
}

#include "video_compute.hpp"

// Same model and deadline accounting on both paths. The CPU path only
// handles colour/resampling when a device lacks the required storage types.
class Engine {
    RIFE model;
    std::unique_ptr<VideoCompute> compute;
    std::unique_ptr<Conversion> cpu;
    std::vector<unsigned char> a,b,mid;
    int64_t epoch=-1, cached=-1;
    int height=0, depth=0, source_w=0, source_h=0;

    bool legacy(RifeSlot &job,bool reuse,Times &times) {
        auto start=Clock::now();
        int h=job.height,w=inference_width(&job);
        if(!cpu || source_w!=job.source_w || source_h!=job.source_h) {
            cpu=std::make_unique<Conversion>(job.source_w,job.source_h);
            a.resize(CAPACITY); b.resize(CAPACITY); mid.resize(CAPACITY);
        }
        auto down=[&](unsigned char *src,unsigned char *dst) {
            if(job.depth==10) cpu->down<uint16_t>(src,dst,w,h);
            else cpu->down<uint8_t>(src,dst,w,h);
        };
        if(reuse) a.swap(b);
        else down(job.a,a.data());
        down(job.b,b.data());
        times.input=elapsed(start);
        auto wrap=[&](unsigned char *ptr){return ncnn::Mat(w,h,ptr,(size_t)3,1);};
        auto output=wrap(mid.data());
        for(int i=1;i<job.factor;i++) {
            start=Clock::now();
            if(model.process(wrap(a.data()),wrap(b.data()),job.fraction[i-1],output))return false;
            times.network+=elapsed(start);
            start=Clock::now();
            if(job.depth==10) cpu->up<uint16_t>(mid.data(),job.result[i-1],w,h);
            else cpu->up<uint8_t>(mid.data(),job.result[i-1],w,h);
            times.output+=elapsed(start);
        }
        return true;
    }
public:
    explicit Engine(int gpu):model(gpu,false,false,false,1,false,true){}
    bool init() {
        if(model.load(L"rife-v4.6"))return false;
        if(!(getenv("DISCATELIER_RIFE_TRACE") && getenv("DISCATELIER_RIFE_CPU_CONVERT"))) {
            compute=std::make_unique<VideoCompute>(model);
            if(!compute->init()) compute.reset();
        }
        return true;
    }
    int accelerated() const {return compute?1:0;}
    bool process(RifeSlot &job) {
        auto start=Clock::now();
        const int h=job.height;
        if(!supported_size(job.source_w,job.source_h) || h>job.source_h || (h!=1440 && h!=720 && h!=900 && h!=1080) ||
           (job.depth!=8 && job.depth!=10) || job.factor<2 || job.factor>MAX_OUTPUTS)return false;
        for(int i=0;i<job.factor-1;i++)
            if(!(job.fraction[i]>0 && job.fraction[i]<1) || (i && job.fraction[i]<=job.fraction[i-1]))return false;
        bool reuse=job.reuse && epoch==job.epoch && height==h && depth==job.depth && cached==job.pts && source_w==job.source_w && source_h==job.source_h;
        if(job.reuse && !reuse)return false;
        Times times;
        if(!(compute?compute->run(job,reuse,times):legacy(job,reuse,times)))return false;
        source_w=job.source_w; source_h=job.source_h;
        cached=job.next_pts; epoch=job.epoch; height=h; depth=job.depth;
        job.input_ms=times.input; job.inference_ms=times.network; job.output_ms=times.output;
        job.total_ms=elapsed(start);
        return true;
    }
    bool warm(RifeSlot &job,int h,int bits) {
        job.source_w=h==1440?2560:WIDTH; job.source_h=h==1440?1440:HEIGHT;
        const int pixels=job.source_w*job.source_h; job.shared_motion=0;
        job.height=h; job.depth=bits; job.factor=2; job.reuse=0;
        job.fraction[0]=0.5f;
        if(bits==10) {
            auto *p=reinterpret_cast<uint16_t*>(job.a);
            std::fill_n(p,pixels,360);
            std::fill_n(p+pixels,pixels/2,512);
        } else {
            memset(job.a,90,pixels); memset(job.a+pixels,128,pixels/2);
        }
        memcpy(job.b,job.a,frame_bytes(job.source_w,job.source_h,bits));
        if(!process(job))return false;
        int y=bits==10?reinterpret_cast<uint16_t*>(job.result[0])[pixels/2]/4:job.result[0][pixels/2];
        epoch=-1;
        return y>=75 && y<=110;
    }
};
