#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include "../native/slot.h"
#include "../native/control.h"
#include "../native/budget.h"
#include "../native/cadence.h"

static void test_cadence(int code,int fps) {
    int64_t start=28250896500LL;
    for(int rate=24;rate<=30;rate++) {
        int64_t tick=nearest_tick(start,fps);
        for(int n=0;n<rate*10;n++) {
            int64_t first=start+n*1000000LL/rate, last=start+(n+1)*1000000LL/rate;
            Cadence c=cadence(code,first,last);
            assert(c.count>=1 && c.count<=MAX_OUTPUTS);
            assert(llabs(c.date[0]-first)<=500000/fps+1);
            for(int j=0;j<c.count;j++) {
                assert(c.date[j]==tick_date(tick++,fps));
                if(j) assert(c.date[j]>first && c.date[j]<last);
            }
        }
        assert(tick-nearest_tick(start,fps)==fps*10);
    }
    int sum=0;
    for(int n=0;n<24000;n++) {
        int64_t first=start+n*1001000000LL/24000, last=start+(n+1)*1001000000LL/24000;
        Cadence c=cadence(code,first,last);
        assert(c.count==fps/24 || c.count==fps/24+1);
        sum+=c.count;
    }
    assert(sum==fps*1001);
    assert(cadence(3,100000,142000).date[2]==128000);
    assert(cadence(FIXED_60,100000,100000).count==1);
    atelier_rife_configure_v1((1080<<12)|(code<<8)|ENABLE);
    assert(settings==((1080<<12)|(code<<8)|ENABLE));
    Budget b={.height=720,.factor=code};
    for(int i=1;i<=75;i++) adjust(&b,settings|ADAPT,i*41708LL,41708,true,false,0);
    assert(!b.height && b.factor==code);
    assert(!can_process(&b,4000000) && can_process(&b,20000000));
    assert(b.factor==code);
}

typedef struct { unsigned char *p_pixels; int i_pitch; } TestPlane;
typedef struct { TestPlane p[1]; struct { int i_visible_width,i_visible_height; } format; } picture_t;
#include "../native/scene.h"

static void test_budget(void) {
    const LONG full=(1440<<12)|(FIXED_60<<8)|ENABLE|ADAPT;
    atelier_rife_configure_v1(full);
    assert(settings==full && source_config(full,1440)==full);
    assert(source_config(full,1080)==((1080<<12)|(FIXED_60<<8)|ENABLE|ADAPT));
    Budget native={.height=1440,.factor=FIXED_60};
    for(int i=1;i<=75;i++) adjust(&native,full,i*41708LL,41708,true,false,0);
    assert(native.height==1080);
    for(int i=76;i<=600;i++) adjust(&native,full,i*41708LL,41708,false,true,15.);
    assert(native.height==1440);
    const LONG config=ADAPT|(900<<12)|(2<<8);
    Budget b={.height=900,.factor=2};
    for(int i=1;i<=75;i++) adjust(&b,config,i*41708LL,41708,i<7,false,0);
    assert(b.height==720);
    for(int i=76;i<=600;i++) adjust(&b,config,i*41708LL,41708,false,true,34.);
    assert(b.height==720);
    for(int i=601;i<=1100;i++) adjust(&b,config,i*41708LL,41708,false,true,15.);
    assert(b.height==900);
    for(int i=1101;i<=1600;i++) adjust(&b,config,i*41708LL,41708,true,false,0);
    assert(!b.height);
    assert(!can_process(&b,70000000));
    assert(!can_process(&b,84999999));
    assert(can_process(&b,85000000));
    assert(b.height==720 && b.factor==2);
}

static void test_scene(void) {
    static unsigned char a[PIXELS], b[PIXELS];
    picture_t left={{{a,WIDTH}},{WIDTH,HEIGHT}}, right={{{b,WIDTH}},{WIDTH,HEIGHT}};
    Scene scene={.automatic=ANIMATION};
    assert(protect(&scene,&left,&right,8,DUP)==1);
    assert(protect(&scene,&left,&right,8,HOLD|(ANIMATION<<6))==1);
    memset(b,220,sizeof b);
    assert(protect(&scene,&left,&right,8,CUT)==2);
    assert(protect(&scene,&left,&right,8,FLASH|(CONCERT<<6))==2);
    assert(protect(&scene,&left,&right,8,0)==0);
    memset(b,10,sizeof b);
    assert(protect(&scene,&left,&right,8,CUT|DUP|HOLD)==0);
}

int main(void) {
    test_cadence(FIXED_30,30);
    test_cadence(FIXED_60,60);
    test_cadence(FIXED_120,120);
    assert(cadence(FIXED_120,103000,155000).count==7);
    test_budget();
    test_scene();
    atelier_rife_configure_v1((900<<12)|(1<<8)|ENABLE);
    assert(settings==0);
    return 0;
}
