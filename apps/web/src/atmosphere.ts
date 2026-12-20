export const atmospheres=['daylight','sunset','night'] as const;
export type Atmosphere=typeof atmospheres[number];
export const atmosphereNames:Record<Atmosphere,string>={daylight:'Daylight',sunset:'Sunset',night:'Night'};
const scenes={
  coast:{
    daylight:{horizon:0xa9c8dd,upper:0x537caa,sun:2.18,fill:2.05,reflection:.38,glow:1,water:0xffffff,lamp:false},
    sunset:{horizon:0xe4a17c,upper:0x565f96,sun:1.45,fill:1.27,reflection:.23,glow:1.18,water:0xe9baba,lamp:true},
    night:{horizon:0x435779,upper:0x0d1937,sun:.28,fill:.96,reflection:.13,glow:.02,water:0x778ab8,lamp:true},
  },
  city:{
    daylight:{horizon:0xc0c7d1,upper:0x6987a5,sun:2.14,fill:2.13,reflection:.38,glow:.84,water:0xffffff,lamp:false},
    sunset:{horizon:0x9a8594,upper:0x31425e,sun:1.18,fill:2.05,reflection:.38,glow:1,water:0xffffff,lamp:false},
    night:{horizon:0x4c567d,upper:0x181e38,sun:.33,fill:1.21,reflection:.22,glow:.03,water:0xffffff,lamp:true},
  },
} as const;
export function sceneLight(world:string,atmosphere:Atmosphere){return scenes[world==='neon'?'city':'coast'][atmosphere];}
