"""Draws landing/stickers-2.webp, the opening screen's art (index.html, landing:start).

Every piece is ours: stickers.cpp describes the solid ones as distance fields and
renders them, flat.mjs draws the scorecard, the phone and the bubbles. No photo, no
fighter, no promotion's mark. In this folder, with Pillow and numpy:

    g++ -O3 -march=native -ffast-math -o r stickers.cpp -lpthread
    node flat.mjs && python3 atlas.py && python3 tint.py

Then copy landing.webp to landing/ under a new number, and the rectangles tint.py
prints into LD_ART. Nothing here is published or run by CI.
"""
import json
import subprocess
from PIL import Image,ImageFilter,ImageChops
import numpy as np
S=560;A="4"
def raw(n,*x):
    subprocess.run(["./r",n,str(S),A,"t.raw",*x],check=True);return Image.frombytes("RGBA",(S,S),open("t.raw","rb").read())
def die(g,o,pad=30):   # die-cut: white edge, soft drop shadow, tight crop
    c=Image.new("RGBA",(g.width+2*pad,g.height+2*pad));c.paste(g,(pad,pad));a=c.getchannel("A")
    m=np.array(a).astype(float)/255
    r=int(o);yy,xx=np.mgrid[-r-1:r+2,-r-1:r+2];d=np.hypot(xx,yy);out=np.zeros_like(m)
    for y,x in zip(*np.where(d<=o+.7),strict=True):
        k=min(1,o+.7-d[y,x]);out=np.maximum(out,np.roll(np.roll(m,y-r-1,0),x-r-1,1)*k)
    edge=Image.fromarray((np.clip(out,0,1)*255).astype("uint8"))
    # close the pinholes the outline leaves
    edge=edge.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9)).filter(ImageFilter.GaussianBlur(.7))
    sh=ImageChops.offset(edge.filter(ImageFilter.GaussianBlur(9)),2,12).point(lambda v:int(v*.5))
    im=Image.new("RGBA",c.size,(0,0,0,0));im.putalpha(sh)
    w=Image.new("RGBA",c.size,(250,249,247,255));w.putalpha(edge);im=Image.alpha_composite(im,w);im=Image.alpha_composite(im,c)
    return im.crop(im.getchannel("A").point(lambda v:255 if v>3 else 0).getbbox())
size=dict(glove=300,belt=330,bell=250,watch=240,lock=230,crown=235,finger=265,tv=260,horn=255,corn=270,bot=265,steak=235,score=235,phone=290,b1=245,b2=250,b3=235,b4=260,b5=210)
sp={}
for n,w in size.items():
    if n in("score","phone") or n[0]=="b" and n[1:].isdigit():
        g=Image.open(f"flat_{n}.png").convert("RGBA");im=die(g,9)
    else: im=die(raw(n),13)
    k=w/max(im.size);sp[n]=im.resize((round(im.width*k),round(im.height*k)),Image.LANCZOS)
for n,p in(("up","0"),("down",".15")):
    g=raw("button","" or p);sp["btn_"+n]=g.crop((0,0,S,S)).resize((400,400),Image.LANCZOS)
bb=sp["btn_up"].getchannel("A").getbbox();sp["btn_up"]=sp["btn_up"].crop(bb);sp["btn_down"]=sp["btn_down"].crop(bb)
W=1280;x=y=h=0;pos={}
for n,im in sorted(sp.items(),key=lambda t:-t[1].height):
    if x+im.width+4>W:x=0;y+=h+4;h=0
    pos[n]=(x,y,im.width,im.height);x+=im.width+4;h=max(h,im.height)
at=Image.new("RGBA",(W,y+h));[at.paste(sp[n],pos[n][:2]) for n in pos]
at.save("atlas.png");at.save("landing.webp",quality=78,method=6,alpha_quality=85)
json.dump(pos,open("atlas.json","w"));import os;print(at.size,os.path.getsize("landing.webp"));print(json.dumps(pos,separators=(",",":")))
bg=Image.new("RGB",at.size,(20,12,16));w=Image.open("landing.webp");bg.paste(w,(0,0),w);bg.save("sheet.png")
