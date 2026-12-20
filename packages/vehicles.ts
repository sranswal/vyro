export const vehicles = {
  strix: { id: 'strix' as const, name: 'STRIX', type: 'Supercar', description: 'Low, quick to turn, and geared for the open coast.',
    mass: 1380, acceleration: 13.1, top: 74, brake: 17, steering: 1.34, grip: 11, suspension: 0.36,
    pitch:43,enginePulses:4,width:1.99,length:4.48,roof:1.13,eye:1.01,chase:6.1,wheels:.34,wheelbase:2.66,
    ratios:[3.15,2.18,1.63,1.27,1.04,.83],finalDrive:3.02,redline:8200,idle:940,
    paints: [{ name: 'Acid Yellow', color: 0xceeb37 }, { name: 'Glacier', color: 0x537f98 }, { name: 'Cinder', color: 0x8a3327 }] },
  nomad: { id: 'nomad' as const, name: 'NOMAD', type: 'SUV', description: 'A planted coastal tourer with more travel on gravel.',
    mass: 2120, acceleration: 8.5, top: 53, brake: 12.4, steering: 1.02, grip: 8.5, suspension: 0.78,
    pitch:28,enginePulses:3,width:2.06,length:4.68,roof:1.83,eye:1.58,chase:7,wheels:.42,wheelbase:2.85,
    ratios:[3.63,2.32,1.67,1.32,1.03,.82],finalDrive:3.65,redline:5900,idle:690,
    paints: [{ name: 'Dune', color: 0x9c785b }, { name: 'Pine', color: 0x52674d }, { name: 'Carbon', color: 0x373d44 }] },
  rift: { id:'rift' as const,name:'RIFT',type:'Sports coupe',description:'A balanced coupe with progressive brakes and a flat cornering stance.',
    mass:1490,acceleration:10.8,top:62,brake:15.1,steering:1.19,grip:10.4,suspension:.45,
    pitch:36,enginePulses:3,width:1.87,length:4.39,roof:1.32,eye:1.16,chase:6.4,wheels:.337,wheelbase:2.62,
    ratios:[3.44,2.25,1.55,1.19,.96,.77],finalDrive:3.38,redline:7300,idle:820,
    paints:[{name:'Ion Blue',color:0x33668e},{name:'Ceramic',color:0xb4afa3},{name:'Plum',color:0x783b63}] },
  metro: { id:'metro' as const,name:'METRO',type:'Urban hatchback',description:'Short, light and quick off the line. Built for the city grid.',
    mass:1090,acceleration:6.9,top:44,brake:11.6,steering:1.45,grip:8.9,suspension:.65,
    pitch:32,enginePulses:2,width:1.73,length:3.73,roof:1.51,eye:1.29,chase:5.7,wheels:.297,wheelbase:2.38,
    ratios:[3.47,1.96,1.29,.96,.75],finalDrive:4.02,redline:6400,idle:750,
    paints:[{name:'Papaya',color:0xd48a39},{name:'Mint',color:0x659880},{name:'Chalk',color:0xd6d5ce}] },
};
export type Vehicle = typeof vehicles[keyof typeof vehicles];
export type VehicleId = keyof typeof vehicles;
