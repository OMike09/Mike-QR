'use strict';
const sharp=require('sharp');
async function trimLogo(image){
 const {data,info}=await sharp(image.buffer,{limitInputPixels:24000000}).rotate().resize({width:768,height:768,fit:'inside',withoutEnlargement:true}).toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const {width:w,height:h}=info,n=w*h;const seen=new Uint8Array(n),queue=new Int32Array(n);let end=0,begin=0;
 const white=i=>{const r=data[i*4],g=data[i*4+1],b=data[i*4+2];return Math.min(r,g,b)>=218&&Math.max(r,g,b)-Math.min(r,g,b)<=25&&data[i*4+3]>=245;};
 const whiteFrame=[0,w-1,n-w,n-1].every(white);
 function visit(i){if(seen[i]||!(data[i*4+3]<8||whiteFrame&&white(i)))return;seen[i]=1;queue[end++]=i;}
 for(let x=0;x<w;x++){visit(x);visit(n-w+x);}for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1);}
 while(begin<end){const i=queue[begin++],x=i%w;if(x)visit(i-1);if(x<w-1)visit(i+1);if(i>=w)visit(i-w);if(i<n-w)visit(i+w);}
 let x0=w,x1=-1,y0=h,y1=-1;for(let i=0;i<n;i++){if(seen[i]||data[i*4+3]<8)continue;const x=i%w,y=Math.floor(i/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
 if(x1<0||y1<0||((x1-x0+1)*(y1-y0+1)<n*.015))return image;
 for(let i=0;i<end;i++)data[queue[i]*4+3]=0;
 const width=x1-x0+1,height=y1-y0+1;
 const buffer=await sharp(data,{raw:{width:w,height:h,channels:4}}).extract({left:x0,top:y0,width,height}).webp({lossless:true}).toBuffer();
 return buffer.length>2*1024*1024?image:{buffer,width,height,mime:'image/webp',bytes:buffer.length};
}
module.exports={trimLogo};
