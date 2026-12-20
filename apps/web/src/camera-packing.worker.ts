const width=640,height=480,header=8;
const canvas=new OffscreenCanvas(width,height);
const drawing=canvas.getContext('2d',{alpha:false,willReadFrequently:true});

self.onmessage=async (event:MessageEvent<{frame:VideoFrame;timestamp:number;raw:boolean}>)=>{
  const {frame,timestamp,raw}=event.data;
  try{
    if(!drawing)throw Error('Offscreen camera canvas unavailable');
    const w=frame.displayWidth,h=frame.displayHeight;
    const cropWidth=Math.min(w,h*4/3),cropHeight=Math.min(h,w*3/4);
    drawing.drawImage(frame,(w-cropWidth)/2,(h-cropHeight)/2,cropWidth,cropHeight,0,0,width,height);
    const pixels=raw?drawing.getImageData(0,0,width,height).data:
      new Uint8Array(await (await canvas.convertToBlob({type:'image/jpeg',quality:.78})).arrayBuffer());
    if(!raw&&(pixels.length+header>150*1024||pixels[0]!==255||pixels[1]!==216)){
      self.postMessage({dropped:true});
      return;
    }
    const packet=new ArrayBuffer(header+pixels.length);
    new DataView(packet).setBigUint64(0,BigInt(timestamp));
    new Uint8Array(packet,header).set(pixels);
    self.postMessage(packet,{transfer:[packet]});
  }catch{
    self.postMessage({failed:true});
  }finally{
    frame.close();
  }
};
