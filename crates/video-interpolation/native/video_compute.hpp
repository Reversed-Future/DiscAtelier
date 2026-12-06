#pragma once
#include "shaders.hpp"
#include "motion.hpp"
#include "command.h"
#include "pipeline.h"

// Record upload, inference and readback together. One fence per output.
// Stage timings measure CPU recording, with GPU completion in network.
struct Times { double input=0, network=0, output=0; };
class VideoCompute {
    RIFE &model;
    ncnn::VulkanDevice *device;
    ncnn::Option opt;
    ncnn::Pipeline input, output, motion;
    bool can_share=false;
    ncnn::VkMat right, time;
    float fraction=0;
    int w=0,h=0,pw=0,ph=0,depth=0,words=0,source_w=0,source_h=0;

    bool compile(ncnn::Pipeline &pipeline,const char *src) {
        std::vector<uint32_t> spv;
        if(ncnn::compile_spirv_module(src,opt,spv)) return false;
        pipeline.set_optimal_local_size_xyz(16,8,1);
        return pipeline.create(spv.data(),spv.size()*4,{})==0;
    }
    void dispatch(ncnn::VkCompute &cmd,const ncnn::Pipeline &pipe,
                  const ncnn::VkMat &src,const ncnn::VkMat &dst,bool down) {
        const auto &tensor=down?dst:src;
        std::vector<ncnn::vk_constant_type> params(7);
        params[0].i=w; params[1].i=h; params[2].i=tensor.w;
        params[3].i=(int)tensor.cstep; params[4].i=depth;
        params[5].i=source_w; params[6].i=source_h;
        ncnn::VkMat grid;
        grid.w=down?pw:source_w/2; grid.h=down?ph:source_h/2; grid.c=1;
        cmd.record_pipeline(&pipe,{src,dst},params,grid);
    }
    bool upload(ncnn::VkCompute &cmd,unsigned char *bytes,ncnn::VkMat &image) {
        ncnn::Mat host(words,bytes,(size_t)4,1);
        ncnn::VkMat raw;
        cmd.record_clone(host,raw,opt);
        image.create(pw,ph,3,(size_t)2,1,opt.blob_vkallocator);
        if(raw.empty() || image.empty()) return false;
        dispatch(cmd,input,raw,image,true);
        return true;
    }
    bool interpolate(ncnn::VkCompute &cmd,const ncnn::VkMat &left,float t,ncnn::VkMat &result,
                     ncnn::VkMat &flow,ncnn::VkMat &mask,bool share) {
        if(time.empty() || t!=fraction) {
            fraction=t;
            time.create(pw,ph,1,(size_t)2,1,opt.blob_vkallocator);
            if(time.empty()) return false;
            std::vector<ncnn::vk_constant_type> params(4);
            params[0].i=pw; params[1].i=ph; params[2].i=(int)time.cstep; params[3].f=t;
            cmd.record_pipeline(model.rife_v4_timestep,{time},params,time);
        }
        auto ex=model.flownet.create_extractor();
        ex.set_blob_vkallocator(opt.blob_vkallocator);
        ex.set_workspace_vkallocator(opt.workspace_vkallocator);
        ex.set_staging_vkallocator(opt.staging_vkallocator);
        if(ex.input("in0",left) || ex.input("in1",right) || ex.input("in2",time)) return false;
        if(share) {
            return !ex.extract("327",flow,cmd) && !ex.extract("332",mask,cmd)
                && !flow.empty() && !mask.empty() && flow.w==pw && flow.h==ph
                && (flow.elempack==1 || flow.elempack==4) && flow.c*flow.elempack==4
                && flow.elemsize==2u*flow.elempack && mask.w==pw && mask.h==ph
                && mask.c==1 && mask.elempack==1 && mask.elemsize==2;
        }
        return !ex.extract("out0",result,cmd) && !result.empty() && result.elempack==1
            && result.elemsize==2 && result.c==3 && result.w==pw && result.h==ph;
    }
    bool reconstruct(ncnn::VkCompute &cmd,const ncnn::VkMat &left,const ncnn::VkMat &flow,
                     const ncnn::VkMat &mask,float t,ncnn::VkMat &result) {
        result.create(pw,ph,3,(size_t)2,1,opt.blob_vkallocator);
        if(result.empty()) return false;
        std::vector<ncnn::vk_constant_type> params(7);
        params[0].i=w; params[1].i=h; params[2].i=pw; params[3].i=(int)left.cstep;
        params[4].i=(int)flow.cstep; params[5].i=flow.elempack; params[6].f=t;
        ncnn::VkMat grid;
        grid.w=pw;grid.h=ph;grid.c=1;
        cmd.record_pipeline(&motion,{left,right,flow,mask,result},params,grid);
        return true;
    }
    bool download(ncnn::VkCompute &cmd,const ncnn::VkMat &result,unsigned char *dst) {
        ncnn::VkMat raw(words,(size_t)4,1,opt.blob_vkallocator);
        if(raw.empty()) return false;
        dispatch(cmd,output,result,raw,false);
        ncnn::Mat host(words,dst,(size_t)4,1);
        cmd.record_clone(raw,host,opt);
        return host.data==dst;
    }
public:
    explicit VideoCompute(RIFE &m):model(m), device(m.vkdev), opt(m.flownet.opt),
        input(device),output(device),motion(device) {
        opt.blob_vkallocator=device->acquire_blob_allocator();
        opt.workspace_vkallocator=opt.blob_vkallocator;
        opt.staging_vkallocator=device->acquire_staging_allocator();
    }
    ~VideoCompute() {
        right.release(); time.release();
        device->reclaim_blob_allocator(opt.blob_vkallocator);
        device->reclaim_staging_allocator(opt.staging_vkallocator);
    }
    bool init() {
        if(!device->info.support_fp16_storage() || !device->info.support_int8_storage()
           || !opt.use_fp16_storage || !compile(input,input_shader) || !compile(output,output_shader)) return false;
        can_share=compile(motion,motion_shader);
        return true;
    }
    bool run(RifeSlot &job,bool reuse,Times &times) {
        auto start=Clock::now();
        if(h!=job.height || w!=inference_width(&job) || depth!=job.depth) { right.release(); time.release(); }
        h=job.height; w=inference_width(&job); pw=(w+31)&~31; ph=(h+31)&~31;
        source_w=job.source_w; source_h=job.source_h;
        depth=job.depth; words=frame_bytes(source_w,source_h,depth)/4;
        ncnn::VkMat left,flow,mask;
        const bool share=job.shared_motion && can_share;
        for(int i=1;i<job.factor;++i) {
            ncnn::VkCompute cmd(device);
            if(i==1) {
                if(reuse && !right.empty()) left=right;
                else if(!upload(cmd,job.a,left)) return false;
                right.release();
                if(!upload(cmd,job.b,right)) return false;
                times.input=elapsed(start);
            }
            ncnn::VkMat result;
            start=Clock::now();
            if((!share || i==1) && !interpolate(cmd,left,share?0.5f:job.fraction[i-1],result,flow,mask,share)) return false;
            if(share && !reconstruct(cmd,left,flow,mask,job.fraction[i-1],result)) return false;
            times.network+=elapsed(start);
            start=Clock::now();
            if(!download(cmd,result,job.result[i-1])) return false;
            times.output+=elapsed(start);
            start=Clock::now();
            if(cmd.submit_and_wait()) return false;
            times.network+=elapsed(start);
        }
        return true;
    }
};
