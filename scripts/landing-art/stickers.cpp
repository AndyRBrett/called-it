// Original sticker art for the Called It! landing screen: signed distance
// shapes, one ray bounce, a studio of soft boxes. ./r <name> <size> <spp> out.ppm(+alpha)
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <thread>
#include <atomic>
#include <functional>
using namespace std; typedef float F;
struct V{F x,y,z;V(F a=0):x(a),y(a),z(a){}V(F a,F b,F c):x(a),y(b),z(c){}};
V operator+(V a,V b){return{a.x+b.x,a.y+b.y,a.z+b.z};}V operator-(V a,V b){return{a.x-b.x,a.y-b.y,a.z-b.z};}V operator*(V a,F s){return{a.x*s,a.y*s,a.z*s};}V operator*(V a,V b){return{a.x*b.x,a.y*b.y,a.z*b.z};}V operator/(V a,V b){return{a.x/b.x,a.y/b.y,a.z/b.z};}
F dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}F len(V a){return sqrtf(dot(a,a));}V nrm(V a){return a*(1/len(a));}V cross(V a,V b){return{a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
F cl(F x,F a=0,F b=1){return x<a?a:x>b?b:x;}F mx(F a,F b){return a>b?a:b;}F mn(F a,F b){return a<b?a:b;}F ss(F a,F b,F x){x=cl((x-a)/(b-a));return x*x*(3-2*x);}V mix(V a,V b,F t){return a*(1-t)+b*t;}
F smin(F a,F b,F k){F h=cl(.5f+.5f*(b-a)/k);return b*(1-h)+a*h-k*h*(1-h);}F smax(F a,F b,F k){return -smin(-a,-b,k);}
V rx(V p,F a){F c=cosf(a),s=sinf(a);return{p.x,c*p.y-s*p.z,s*p.y+c*p.z};}V ry(V p,F a){F c=cosf(a),s=sinf(a);return{c*p.x+s*p.z,p.y,-s*p.x+c*p.z};}V rz(V p,F a){F c=cosf(a),s=sinf(a);return{c*p.x-s*p.y,s*p.x+c*p.y,p.z};}
F sph(V p,F r){return len(p)-r;}F ell(V p,V r){F k0=len(p/r),k1=len(p/(r*r));return k0*(k0-1)/k1;}
F box(V p,V b,F r){V q(fabsf(p.x)-b.x+r,fabsf(p.y)-b.y+r,fabsf(p.z)-b.z+r);return len(V(mx(q.x,0),mx(q.y,0),mx(q.z,0)))+mn(mx(q.x,mx(q.y,q.z)),0)-r;}
F cap(V p,V a,V b,F r){V pa=p-a,ba=b-a;return len(pa-ba*cl(dot(pa,ba)/dot(ba,ba)))-r;}
F cap2(V p,V a,V b,F r1,F r2){V pa=p-a,ba=b-a;F h=cl(dot(pa,ba)/dot(ba,ba));return (len(pa-ba*h)-(r1+(r2-r1)*h))*.9f;}
F tor(V p,F R,F r){F q=hypotf(p.x,p.z)-R;return hypotf(q,p.y)-r;} // around y
F cyl(V p,F h,F r,F rd){F dx=hypotf(p.x,p.z)-r+rd,dy=fabsf(p.y)-h+rd;return mn(mx(dx,dy),0)+hypotf(mx(dx,0),mx(dy,0))-rd;}
F cone(V p,F h,F r1,F r2,F rd){F t=cl((p.y+h)/(2*h)),r=r1+(r2-r1)*t;F dx=(hypotf(p.x,p.z)-r+rd),dy=fabsf(p.y)-h+rd;F s=1/sqrtf(1+powf((r2-r1)/(2*h),2));dx*=s;return mn(mx(dx,dy),0)+hypotf(mx(dx,0),mx(dy,0))-rd;}
F star2(F x,F y,F r,F in){ // 5-point star, 2D
  F a=atan2f(x,y),s=2*M_PI/5;a=fmodf(a+20*M_PI+s/2,s)-s/2;F l=hypotf(x,y);F px=l*sinf(fabsf(a)),py=l*cosf(a);
  F ax=0,ay=r,bx=in*sinf(s/2),by=in*cosf(s/2);F ex=bx-ax,ey=by-ay,wx=px-ax,wy=py-ay;F h=cl((wx*ex+wy*ey)/(ex*ex+ey*ey));F d=hypotf(wx-ex*h,wy-ey*h);return (ex*wy-ey*wx>0?1:-1)*d;}
F ext(F d2,F z,F h,F rd){F a=d2+rd,b=fabsf(z)-h+rd;return mn(mx(a,b),0)+hypotf(mx(a,0),mx(b,0))-rd;}
struct M{V c;F metal,rough,coat;};struct H{F d;int m;};
M mats[]={
 {{.66f,.010f,.018f},0,.35f,1},   //0 red leather, glossy
 {{.93f,.92f,.90f},0,.5f,.6f},    //1 white
 {{1.f,.56f,.10f},1,.18f,0},      //2 gold
 {{.90f,.92f,.96f},1,.12f,0},     //3 chrome
 {{.035f,.036f,.042f},0,.4f,.8f}, //4 black
 {{.10f,.10f,.115f},0,.7f,.35f},  //5 dark leather
 {{1.f,.80f,.34f},0,.8f,.3f},    //6 popcorn
 {{.015f,.16f,.80f},0,.3f,1},      //7 blue
 {{.10f,.95f,.65f},0,.3f,1},      //8 mint (lit)
 {{.36f,.008f,.015f},0,.45f,.8f},   //9 deep red
 {{.98f,.70f,.58f},0,.5f,.7f},    //10 fat
 {{.98f,.95f,.86f},0,.55f,.5f},   //11 bone
 {{.72f,.77f,.84f},0,.35f,1},     //12 bot shell
 {{.26f,.10f,.035f},0,.5f,.5f},    //13 wood
};
void u(H&h,F d,int m){if(d<h.d){h.d=d;h.m=m;}}
typedef H(*Map)(V);
H glove(V p){H h{9,0};p.y-=.08f;
  F b=ell(p-V(.04f,.42f,-.02f),V(.60f,.55f,.50f));b=smin(b,ell(p-V(.0f,-.06f,-.02f),V(.50f,.50f,.42f)),.22f);
  b=smin(b,ell(p-V(.06f,.36f,.26f),V(.50f,.36f,.34f)),.16f);              // curled fingers
  F gr=fabsf(p.y-(.02f+.10f*p.x*p.x))-.012f;b=smax(b,-mx(gr,.30f-p.z),.05f); // where the fingers meet the palm
  F t=cap2(p,V(-.42f,-.22f,.22f),V(-.50f,.30f,.38f),.20f,.215f);t=smin(t,sph(p-V(-.36f,-.30f,.10f),.22f),.15f);
  F g=smin(b,t,.035f);
  F seam=fabsf(p.x-.06f)-.006f;g=smax(g,-mx(seam,.25f-p.y+(p.z>0?9:0)),.02f);
  u(h,g,0);
  V q=p-V(0,-.74f,-.02f);F r=hypotf(q.x/1.08f,q.z);
  F c=cone(V(q.x/1.08f,q.y,q.z),.27f,.43f,.385f,.06f);u(h,c,1);
  u(h,tor(V(q.x/1.08f,q.y+.25f,q.z),.41f,.05f),0);u(h,tor(V(q.x/1.08f,q.y-.20f,q.z),.385f,.04f),0);
  F st=ext(star2(q.x+.02f,q.y+.02f,.17f,.075f),q.z-.41f,.045f,.015f);u(h,st,0);
  (void)r;return h;}
H belt(V p){H h{9,0};V q=p;q.z+=.42f*p.x*p.x;q.y+=0.f; // strap bends back
  F s=box(q,V(1.18f,.27f,.055f),.05f);u(h,s,5);
  F st=mx(fabsf(fabsf(q.y)-.215f)-.010f,fabsf(q.z-.055f)-.012f);st=mx(st,fabsf(q.x)-1.14f);u(h,st,2);
  V c=q-V(0,0,.10f);F l=hypotf(c.x,c.y*1.0f);
  F a=atan2f(c.y,c.x);F sc=.50f+.028f*cosf(a*12);
  F pl=ext(l-sc,c.z,.055f,.03f)*.8f;u(h,pl,2);
  u(h,hypotf(l-.415f,c.z-.055f)-.026f,2);
  F in=ext(l-.36f,c.z-.045f,.03f,.012f);u(h,in,9);
  F s2=star2(c.x,c.y+.012f,.31f,.128f);F sz=mx(s2,0);(void)sz;F stt=ext(s2,c.z-.075f,.05f+cl(-s2*.35f,0,.05f),.02f)*.75f;u(h,stt,2);
  for(int i=-1;i<=1;i+=2){V e=q-V(i*.80f,0,.075f);F ee=ext(len(V(e.x*1.25f,e.y,0))-.22f,e.z,.04f,.025f)*.75f;u(h,ee,2);F g=ell(e-V(0,0,.05f),V(.10f,.12f,.05f));u(h,g,i<0?0:0);}
  for(int k=0;k<12;k++){F an=k*M_PI/6+M_PI/12;u(h,sph(c-V(cosf(an)*.47f,sinf(an)*.47f,.055f),.022f),1);}
  return h;}
H bell(V p){H h{9,0};V q=rx(p-V(0,.05f,0),.0f); // dome facing the camera, on a wooden plate
  u(h,box(q-V(0,-.02f,-.36f),V(.58f,.78f,.07f),.07f),13);
  V d(q.x,q.z,q.y-.14f);d=V(q.x,q.z+.26f,q.y-.14f);
  F R=hypotf(q.x,q.y-.14f),z=q.z+.22f; // bowl profile
  F o=sqrtf(R*R/(.60f*.60f)+z*z/(.44f*.44f))-1;o*=.42f;F shell=smax(o,-z-.02f,.03f);
  u(h,shell*.9f,2);u(h,hypotf(R-.60f,z)-.045f,2);
  u(h,hypotf(R-.36f,z-.345f)-.012f,2);
  u(h,sph(q-V(0,.14f,.245f),.085f),3);
  u(h,cap(q,V(.10f,-.74f,.02f),V(.20f,-.42f,.16f),.045f),3);u(h,sph(q-V(.21f,-.40f,.17f),.125f),0);
  u(h,box(q-V(.06f,-.74f,-.12f),V(.12f,.07f,.20f),.03f),4);
  for(int i=-1;i<=1;i+=2)for(int j=-1;j<=1;j+=2)u(h,sph(q-V(i*.47f,-.02f+j*.67f,-.285f),.045f),3);
  return h;}
H watch(V p){H h{9,0};V q=p-V(0,-.12f,0);V c(q.x,q.z,q.y);
  u(h,cyl(c,.15f,.70f,.07f),3);u(h,tor(c-V(0,.13f,0),.62f,.055f),3);
  u(h,cyl(c-V(0,.12f,0),.03f,.58f,.01f),1);
  u(h,cyl(q-V(0,.78f,0),.10f,.11f,.03f),3);u(h,cyl(q-V(0,.95f,0),.085f,.17f,.035f),0);
  {V b=rz(q,.62f)-V(0,.76f,0);u(h,cyl(b,.10f,.08f,.025f),3);u(h,cyl(b-V(0,.10f,0),.05f,.10f,.02f),0);}
  for(int i=0;i<12;i++){V b=rz(q,i*M_PI/6)-V(0,.48f,.155f);u(h,box(b,V(i%3?.014f:.026f,i%3?.045f:.07f,.012f),.005f),4);}
  {V b=rz(q,.95f);u(h,box(b-V(0,.17f,.185f),V(.022f,.27f,.014f),.012f),0);}
  {V b=rz(q,-.55f);u(h,box(b-V(0,.10f,.175f),V(.028f,.18f,.012f),.012f),4);}
  u(h,sph(q-V(0,0,.17f),.055f),0);return h;}
H lock(V p){H h{9,0};V q=p-V(0,-.25f,0);
  u(h,box(q,V(.56f,.46f,.25f),.13f),2);
  V s=q-V(0,.46f,0);F R=(s.y>.12f)?hypotf(s.x,s.y-.12f)-.33f:fabsf(fabsf(s.x)-.33f);F d=hypotf(s.y>.12f?R:R,s.z)-.085f;d=mx(d,-s.y-.1f);u(h,d,3);
  F k=mn(hypotf(q.x,q.y-.07f)-.10f,mx(fabsf(q.x)-.045f-(-q.y)*.06f,fabsf(q.y+.08f)-.14f));
  H b=h;F kd=ext(k,q.z-.25f,.05f,.005f);if(-kd>h.d-.0f&&h.m==2){}
  u(h,ext(k,q.z-.245f,.012f,.004f),4);(void)b;
  u(h,ext(fabsf(box(V(q.x,q.y,0),V(.46f,.36f,1),.10f))-.010f,q.z-.25f,.008f,.003f),2);
  return h;}
H crown(V p){H h{9,0};V q=p-V(0,-.15f,0);F a=atan2f(q.x,q.z),R=hypotf(q.x,q.z);
  F n=5,s=2*M_PI/n,am=fmodf(a+20*M_PI+s/2,s)-s/2;F top=.52f-fabsf(am)/(s/2)*.50f;
  F r=.60f+.10f*(q.y+.4f);F sh=smax(fabsf(R-r)-.035f,smax(-(q.y+.42f),(q.y-top)*.62f,.03f),.03f);u(h,sh*.8f,2);
  u(h,tor(q+V(0,.40f,0),.60f,.065f),2);u(h,tor(q+V(0,.20f,0),.625f,.028f),2);
  for(int i=0;i<5;i++){V b=ry(q,-i*s);u(h,sph(b-V(0,.56f,.70f),.085f),i%2?1:0);u(h,ell(b-V(0,-.02f,.675f),V(.075f,.10f,.05f)),i%2?7:0);}
  for(int i=0;i<10;i++){V b=ry(q,-(i+.5f)*s/2);u(h,sph(b-V(0,-.30f,.655f),.034f),1);}
  u(h,ell(q-V(0,-.10f,0),V(.54f,.40f,.54f)),9);return h;}
H finger(V p){H h{9,0};V q=p-V(0,-.10f,0);F x=q.x,y=q.y;
  auto bx=[](F x,F y,F w,F hh,F r){F a=fabsf(x)-w+r,b=fabsf(y)-hh+r;return mn(mx(a,b),0)+hypotf(mx(a,0),mx(b,0))-r;};
  F d=bx(x,y+.18f,.46f,.40f,.16f);d=smin(d,bx(x+.20f,y-.52f,.165f,.52f,.16f),.05f); // palm, the finger
  for(int i=0;i<3;i++)d=smin(d,bx(x-.02f-i*.17f+.0f,y-.20f+i*.035f,.095f,.17f,.09f),.03f);
  {F c=cosf(-.75f),s=sinf(-.75f),X=x+.52f,Y=y+.02f;d=smin(d,bx(c*X-s*Y,s*X+c*Y,.13f,.30f,.125f),.08f);}
  d=smin(d,bx(x,y+.66f,.36f,.22f,.05f),.05f);
  F e=ext(d,q.z,.17f,.10f);
  F gr=9;for(int i=0;i<2;i++)gr=mn(gr,mx(fabsf(x-.105f-i*.17f)-.010f,fabsf(y-.22f)-.15f));gr=mn(gr,mx(fabsf(y-.03f)-.010f,fabsf(x-.18f)-.24f));
  e=smax(e,-mx(gr,.12f-q.z),.03f);u(h,e,7);
  F one=mn(bx(x-.01f,y+.30f,.058f,.21f,.012f),mn(bx(x-.01f,y+.50f,.15f,.045f,.012f),0+bx((x+.065f)*.82f+(y+.145f)*.57f,-(x+.065f)*.57f+(y+.145f)*.82f,.085f,.042f,.012f)));
  u(h,ext(one,q.z-.165f,.035f,.012f),1);return h;}
H tv(V p){H h{9,0};V q=p-V(0,-.16f,0);
  u(h,box(q,V(.74f,.54f,.36f),.17f),0);u(h,box(q-V(-.13f,.01f,.34f),V(.50f,.41f,.05f),.05f),4);
  {V e=q-V(-.13f,.01f,.375f);u(h,box(e,V(.425f,.335f,.035f+.035f*(1-ss(0,.5f,hypotf(e.x,e.y)))),.032f)*.9f,8);
   F zz=.425f;auto ln=[&](F ax,F ay,F bx,F by){V k(e.x,e.y,0);return cap(k,V(ax-.035f,ay,0),V(bx-.035f,by,0),.038f);};
   F ko=mn(ln(-.30f,-.16f,-.30f,.16f),mn(ln(-.27f,-.0f,-.11f,.16f),ln(-.22f,.03f,-.10f,-.16f)));
   ko=mn(ko,fabsf(box(V(e.x-.065f,e.y,0),V(.125f,.165f,1),.11f))-.036f);ko=mn(ko,mn(ln(.31f,-.0f,.315f,.16f),hypotf(e.x-.277f,e.y+.15f)-.045f));
   u(h,mx(ko,fabsf(q.z-zz)-.028f)*.8f,4);}
  for(int i=0;i<2;i++){V k(q.x-.53f,q.z-.37f,q.y-.24f+i*.27f);u(h,cyl(k,.06f,.095f,.025f),3);}
  for(int i=0;i<3;i++)u(h,box(q-V(.53f,-.24f-i*.075f,.36f),V(.085f,.018f,.02f),.01f),4);
  u(h,sph(q-V(0,.54f,0),.13f),4);u(h,cap(q,V(0,.56f,0),V(-.42f,1.06f,0),.022f),3);u(h,cap(q,V(0,.56f,0),V(.36f,1.10f,0),.022f),3);u(h,sph(q-V(-.42f,1.06f,0),.055f),1);u(h,sph(q-V(.36f,1.10f,0),.055f),1);
  for(int i=-1;i<=1;i+=2)for(int j=-1;j<=1;j+=2)u(h,cap(q,V(i*.45f,-.50f,j*.18f),V(i*.54f,-.72f,j*.22f),.05f),13);
  return h;}
H horn(V p){H h{9,0};V q=rz(p,-.0f);V a(-q.y,q.x,q.z);a=V(q.y,q.x,q.z); // axis along x
  F t=cl((a.y+.55f)/1.25f);F r=.17f+.42f*powf(t,1.7f);F R=hypotf(a.x,a.z);
  F sh=mx(fabsf(R-r)-.035f,fabsf(a.y-.07f)-.62f)*.7f;u(h,sh,1);u(h,tor(a-V(0,.70f,0),.60f,.055f),0);
  F fill=mx(R-r+.02f,fabsf(a.y+.02f)-.45f)*.7f;u(h,fill,4);
  u(h,cyl(a+V(0,.66f,0),.17f,.21f,.05f),0);u(h,cyl(a+V(0,.86f,0),.05f,.13f,.03f),4);
  u(h,cap(q,V(-.42f,-.16f,0),V(-.30f,-.66f,0),.085f),4);u(h,box(q-V(-.27f,-.38f,0),V(.04f,.07f,.045f),.02f),0);
  u(h,sph(a-V(0,.42f,0),.13f),2);return h;}
F fr(F x){x=sinf(x*127.1f)*43758.5453f;return x-floorf(x);}
H corn(V p){H h{9,0};V q=p-V(0,-.28f,0);F a=atan2f(q.x,q.z);
  F c=cone(q,.55f,.42f,.60f,.03f);F pl=.012f*cosf(a*24)*ss(-.60f,-.40f,q.y);u(h,(c+pl)*.8f,cosf(a*8)>0?0:1);
  u(h,tor(q-V(0,.55f,0),.60f,.03f),1);
  u(h,ell(q-V(0,.52f,0),V(.52f,.30f,.52f)),6);for(int i=0;i<44;i++){F rr=sqrtf(fr(i+1))*.54f,an=i*2.4f;F y=.60f+.36f*(1-rr*rr/.31f)+fr(i+40)*.08f;V c0(rr*cosf(an),y,rr*sinf(an));V b=q-c0;if(len(b)>.35f){u(h,len(b)-.22f,6);continue;}
    F k=sph(b,.085f);for(int j=0;j<4;j++){F u1=fr(i*7+j)*6.28f,v=fr(i*3+j*5)*2-1;F w=sqrtf(1-v*v);k=smin(k,sph(b-V(w*cosf(u1),v,w*sinf(u1))*.085f,.072f),.035f);}u(h,k,6);}
  return h;}
H bot(V p){H h{9,0};V q=p-V(0,-.05f,0);
  u(h,box(q,V(.62f,.50f,.45f),.22f),12);
  F f=box(q-V(0,.02f,.42f),V(.49f,.33f,.07f),.07f);u(h,f,4);
  for(int i=-1;i<=1;i+=2){V e=q-V(i*.21f,.09f,.49f);u(h,ell(e,V(.085f,.115f,.03f)),8);
    u(h,cap(V(rz(q-V(i*.22f,.27f,.50f),i*.32f)),V(-.10f,0,0),V(.10f,0,0),.022f),8); // brows
    V r(q.y,q.x-i*.66f,q.z);u(h,cyl(r,.07f,.19f,.05f),0);}
  {F m=fabsf(hypotf(q.x,(q.y-.02f))-.20f)-.022f;m=mx(m,q.y+.10f);u(h,mx(m,fabsf(q.z-.49f)-.025f),8);}
  u(h,cap(q,V(0,.48f,0),V(0,.78f,0),.03f),3);u(h,sph(q-V(0,.84f,0),.10f),0);
  u(h,cyl(q+V(0,.56f,0),.10f,.26f,.04f),4);
  u(h,mx(fabsf(box(q,V(.62f,.50f,.45f),.22f)-.022f)-.022f,fabsf(q.y-.37f)-.062f)*.9f,0);return h;}
H steak(V p){H h{9,0};V q=rz(p,.25f);F d2=hypotf(q.x*.86f,q.y)-.62f;d2=smin(d2,hypotf(q.x-.42f,q.y-.30f)-.36f,.25f);d2=smax(d2,-(hypotf(q.x+.10f,q.y-.86f)-.32f),.16f);d2=smin(d2,hypotf(q.x+.46f,q.y+.32f)-.34f,.2f);
  u(h,ext(d2,q.z,.17f,.11f),10);u(h,ext(d2+.085f,q.z,.195f,.05f),0);
  F b=hypotf(q.x-.26f,q.y-.16f)-.17f;u(h,ext(b,q.z,.215f,.03f),11);u(h,ext(b+.07f,q.z,.222f,.02f),9);
  F v=fabsf(q.y+.16f+.10f*sinf(q.x*6.f)+.0f)-.020f;v=mx(v,d2+.16f);v=mx(v,q.x-.30f);u(h,ext(v,q.z,.202f,.01f)*.8f,10);
  F v2=fabsf(q.x+.36f+.07f*sinf(q.y*8.f))-.017f;v2=mx(v2,d2+.17f);v2=mx(v2,-q.y-.06f);u(h,ext(v2,q.z,.202f,.01f)*.8f,10);
  return h;}
F PR=0;
H button(V p){H h{9,0};V q=p-V(0,-.22f,0); // the big red one: chrome ring, a dome that goes down
  u(h,cyl(q+V(0,.20f,0),.20f,1.02f,.09f),4);u(h,tor(q-V(0,.02f,0),.88f,.10f),3);
  F y=q.y-.16f+PR;F R=hypotf(q.x,q.z);V d(q.x,y,q.z);
  F dome=smin(cyl(V(q.x,y+.12f,q.z),.24f,.74f,.10f),1e3f,.01f);F top=ell(V(q.x,y-.04f,q.z),V(.74f,.34f,.74f));dome=smin(dome,top,.10f);u(h,dome*.9f,0);(void)R;(void)d;
  F sf=ell(V(q.x,y-.04f,q.z),V(.74f,.34f,.74f));
  F bar=mx(fabsf(q.x)-(.075f+.045f*cl((-q.z+.02f)/.34f)),0);bar=mx(fabsf(q.x)-(.060f+.060f*cl((-q.z+.14f)/.44f)),fabsf(q.z+.06f)-.29f);F dot2=hypotf(q.x,q.z-.40f)-.105f;
  F ex=mn(bar,dot2);u(h,smax(smax(ex,fabsf(sf)-.028f,.02f),-q.y,.01f)*.8f,1);
  return h;}
struct O{const char*n;Map m;F yaw,pitch,roll,zoom;F oy;};
O objs[]={{"glove",glove,-.45f,.10f,-.30f,1.24f,-.02f},{"belt",belt,.28f,.18f,.16f,1.30f,0},{"bell",bell,-.42f,.12f,.10f,1.10f,-.0f},{"watch",watch,.42f,.12f,.20f,1.22f,.05f},{"lock",lock,-.42f,.14f,-.14f,1.05f,.05f},
 {"crown",crown,.2f,-.30f,-.20f,1.05f,.02f},{"finger",finger,-.42f,.06f,-.18f,1.14f,.08f},{"tv",tv,-.36f,.14f,-.08f,1.22f,.02f},{"horn",horn,-.55f,.12f,-.42f,1.12f,0},{"corn",corn,.2f,-.34f,.16f,1.10f,.10f},{"bot",bot,-.36f,.14f,.10f,1.12f,.08f},{"steak",steak,.35f,.10f,.0f,1.08f,0},{"button",button,0,-.80f,0,1.16f,-.06f}};
O*ob;V xf(V p){p=rz(p,ob->roll);p=rx(p,ob->pitch);p=ry(p,ob->yaw);return p;}
H map(V p){return ob->m(xf(p));}
V nor(V p){F e=.0012f;V a(1,-1,-1),b(-1,-1,1),c(-1,1,-1),d(1);return nrm(a*map(p+a*e).d+b*map(p+b*e).d+c*map(p+c*e).d+d*map(p+d*e).d);}
F tr(V o,V d,F mxT,int st=160){F t=0;for(int i=0;i<st&&t<mxT;i++){F h=map(o+d*t).d;if(h<.0006f)return t;t+=h*.85f;}return -1;}
F shd(V o,V d,F k){F t=.03f,r=1;for(int i=0;i<60&&t<3;i++){F h=map(o+d*t).d;r=mn(r,k*h/t);if(r<.005f)return 0;t+=cl(h,.012f,.2f);}return cl(r);}
F ao(V p,V n){F o=0,s=1;for(int i=1;i<6;i++){F h=.03f*i*i*.6f;o+=(h-map(p+n*h).d)*s;s*=.62f;}return cl(1-1.5f*o);}
V env(V d,F r){ // soft boxes: big one above left, strip right, low warm fill
  V c=mix(V(.05f,.05f,.06f),V(.30f,.32f,.38f),ss(-.6f,.9f,d.y));F s=.06f+r*.5f;
  auto bx=[&](V dir,F w,F h,V col){dir=nrm(dir);V a=nrm(cross(V(0,1,0),dir)),b=cross(dir,a);F z=dot(d,dir);if(z<=0)return;F x=fabsf(dot(d,a)/z),y=fabsf(dot(d,b)/z);F m=(1-ss(w-s,w+s,x))*(1-ss(h-s,h+s,y));c=c+col*m;};
  bx(V(-.7f,.9f,.75f),.55f,.38f,V(3.6f,3.55f,3.4f));bx(V(1.1f,.15f,.35f),.16f,.9f,V(2.3f,2.4f,2.7f));bx(V(.2f,-.8f,.7f),.7f,.16f,V(.8f,.55f,.45f));bx(V(-1,-.1f,-.2f),.3f,.8f,V(1.2f,1.1f,1.1f));return c;}
V shade(V p,V rd,int bounce){
  H h=map(p);M m=mats[h.m];V n=nor(p);
  if(h.m==0||h.m==5){ // leather grain
    V q=xf(p)*38;F g=sinf(q.x+1.3f*sinf(q.y*.9f))*sinf(q.y+1.1f*sinf(q.z))*sinf(q.z+1.2f*sinf(q.x*.8f));n=nrm(n+V(g,-g,g*.5f)*(ob->m==glove||ob->m==belt?.018f:0));}
  V L=nrm(V(-.55f,.85f,.70f)),v=rd*-1,r=rd-n*(2*dot(rd,n));F nl=mx(dot(n,L),0),s=nl>0?shd(p+n*.004f,L,9):0,A=ao(p,n);
  F fres=powf(1-cl(dot(n,v)),5);V amb=mix(V(.16f,.12f,.13f),V(.46f,.48f,.56f),n.y*.5f+.5f)*A;V rim=V(.5f,.55f,.7f)*ss(.55f,1,1-cl(dot(n,v)))*ss(-.2f,.6f,n.x)*.5f*A;
  V diff=m.c*(amb+V(2.05f,1.98f,1.85f)*(nl*s)+rim);
  if(m.metal==0){F w=cl(dot(n,L)*-.3f+.1f);diff=diff+m.c*m.c*w*.3f;} 
  V re=env(r,m.rough);if(bounce){F t=tr(p+n*.01f,r,4,90);if(t>0)re=shade(p+n*.01f+r*t,r,0)*.9f;}
  V col;if(m.metal>0)col=m.c*re*(.55f+.45f*A)+m.c*amb*.18f+V(1,1,1)*re*fres*.3f+m.c*(nl*s*.35f);
  else{F k=(.045f+.75f*fres)*m.coat;col=diff*(1-k)+re*k*(.4f+.6f*A);V hv=nrm(L+v);col=col+V(1,.98f,.94f)*(powf(mx(dot(n,hv),0),m.rough>.45f?40:110)*s*.55f*m.coat);}
  if(h.m==8)col=col*.35f+m.c*1.25f;return col;}
int main(int c,char**v){string n=v[1];int S=atoi(v[2]),A=atoi(v[3]);for(auto&o:objs)if(n==o.n)ob=&o;if(c>5)PR=atof(v[5]);
  vector<F> im(S*S*4);atomic<int> row{0};vector<thread> th;
  for(int t=0;t<4;t++)th.emplace_back([&]{int y;while((y=row++)<S)for(int x=0;x<S;x++){V sum(0);F al=0;for(int i=0;i<A*A;i++){F sx=(x+(i%A+.5f)/A)/S*2-1,sy=1-(y+(i/A+.5f)/A)/S*2;
      V ro(0,ob->oy,5.2f),rd=nrm(V(sx*ob->zoom,sy*ob->zoom,-5.2f));F b=tr(ro,rd,8,220);if(b>0){V q=shade(ro+rd*b,rd,1);auto tm=[](F x){x*=.92f;x=(x*(2.51f*x+.03f))/(x*(2.43f*x+.59f)+.14f);return powf(cl(x),1/2.2f);};{F l=dot(q,V(.25f,.65f,.1f));q=V(mx(0,l+(q.x-l)*1.12f),mx(0,l+(q.y-l)*1.12f),mx(0,l+(q.z-l)*1.12f));}sum=sum+V(tm(q.x),tm(q.y),tm(q.z));al+=1;}}
      F*o=&im[(y*S+x)*4];if(al>0){o[0]=sum.x/al;o[1]=sum.y/al;o[2]=sum.z/al;}o[3]=al/(A*A);}});
  for(auto&t:th)t.join();FILE*f=fopen(v[4],"wb");vector<unsigned char>o(S*S*4);for(size_t i=0;i<o.size();i++)o[i]=(unsigned char)(cl(im[i])*255+.5f);fwrite(o.data(),1,o.size(),f);fclose(f);}
