const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {createContext,runInContext}=require("node:vm");
const assert=require("node:assert/strict");
const test=require("node:test");
const script=readFileSync(join(__dirname,"../index.html"),"utf8").match(/<script>([\s\S]+)<\/script>/)[1];

function boot(reduced=false) {
  const calls=[];
  let path=[];
  const stack=[];
  const ctx=new Proxy({
    fillRect(){calls.push({style:this.fillStyle});},
    beginPath(){path=[];},
    moveTo(x,y){path.push([x,y]);},
    lineTo(x,y){path.push([x,y]);},
    stroke(){if(typeof this.strokeStyle==="string"&&this.strokeStyle.startsWith("rgba(178,219,250,"))calls.push({streaks:path.slice()});},
    save(){stack.push([this.fillStyle,this.strokeStyle,this.globalAlpha]);},
    restore(){[this.fillStyle,this.strokeStyle,this.globalAlpha]=stack.pop();},
  },{get:(o,k)=>o[k]??(()=>({addColorStop(){},width:0}))});
  const element=()=>({getContext:()=>ctx,addEventListener(){},setAttribute(){},style:{},pause(){},play(){return Promise.resolve();}});
  const nodes=Object.fromEntries(["game","soundtrack","music-toggle","sfx-toggle"].map(k=>[k,element()]));
  const document={...element(),getElementById:id=>nodes[id],createElement:element,documentElement:{},hidden:false};
  const window={...element(),innerWidth:667,innerHeight:375,matchMedia:()=>({matches:reduced})};
  const env=createContext({document,window,localStorage:{getItem(){return null;},setItem(){}},navigator:{userAgent:""},requestAnimationFrame(){},setTimeout(){}});
  runInContext(script,env);
  return {
    run:code=>runInContext(code,env),
    render(z,t){
      calls.length=0;
      runInContext(`G.state="play"; G.playerZ=G.pz=${z}; G.time=${t}; render(1)`,env);
      return calls.slice();
    }
  };
}
test("the shower fades in by distance, clears completely, and a restart is dry",()=>{
  const a=boot();
  assert.equal(a.run("rainAt(0)"),0);
  assert.equal(a.run("rainAt(650)"),0);
  assert.ok(a.run("rainAt(800)>0 && rainAt(800)<rainAt(880)"));
  assert.equal(a.run("rainAt(1200)"),1);
  assert.ok(a.run("rainAt(1750)>rainAt(1940) && rainAt(1940)>0"));
  assert.equal(a.run("rainAt(2080)"),0);
  assert.equal(a.run("rainAt(3400)"),0);
  a.run("G.playerZ=1250");
  assert.equal(a.run("window.__test.weather()"),1);
  a.run("resetGame()");
  assert.equal(a.run("window.__test.weather()"),0);
});
test("the wet frame changes road, mirror and rain motion without taking over the cockpit",()=>{
  const a=boot(),streaks=rows=>rows.find(x=>x.streaks)?.streaks;
  const dry=a.render(250,12),wet=a.render(1240,18);
  assert.ok(dry.some(r=>r.style==="#9c6a3c"));
  assert.ok(wet.some(r=>r.style==="#253346"));
  assert.ok(wet.some(r=>r.style==="#223143")); // Wet mirror palette is applied independently.
  assert.ok(!streaks(dry));
  assert.ok(streaks(wet).length>30);
  assert.notDeepEqual(streaks(a.render(1240,19)),streaks(wet));
  const reduced=boot(true);
  const fixed=streaks(reduced.render(1240,18));
  assert.ok(fixed.length<streaks(wet).length);
  assert.deepEqual(streaks(reduced.render(1240,19)),fixed);
});
test("rendering rain leaves steering and sim state untouched",()=>{
  const a=boot();
  a.run("resetGame(); G.state='play'; G.playerZ=G.pz=1000; G.speed=55; input.axis=.4");
  const before=a.run("JSON.stringify([G.playerZ,G.playerX,G.speed,G.armor,G.time,G.distance,input.axis])");
  a.run("render(1)");
  assert.equal(a.run("JSON.stringify([G.playerZ,G.playerX,G.speed,G.armor,G.time,G.distance,input.axis])"),before);
  a.run("update(1/60)");
  assert.ok(a.run("G.playerZ>1000 && G.playerX>0 && G.speed>55"));
});
