import * as T from './vendor/three.js';

const canvas = document.querySelector('#volume');
const renderer = new T.WebGLRenderer({canvas,alpha:true,antialias:true});
const scene = new T.Scene();
const camera = new T.OrthographicCamera(-3,3,1.6,-1.6,.1,40);
camera.position.set(4,3.8,7);
camera.lookAt(0,0,0);
scene.add(new T.HemisphereLight(0xffffff,0x514b45,2));
const light = new T.DirectionalLight(0xffffff,2);
light.position.set(-3,5,2);
scene.add(light);
const fields = ['input-tokens','output-tokens'].map(id => document.getElementById(id));
const bars = [0x3856b0,0xf57843].map(color => {
  const bar = new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial({color}));
  scene.add(bar);
  return bar;
});
function draw(){
  if(!canvas.clientWidth) return;
  const values = fields.map(field => Math.max(0,Number(field.value)||0));
  const total = values[0]+values[1];
  let edge = -2.2;
  bars.forEach((bar,i) => {
    const length = total ? 4.4*values[i]/total : 0;
    bar.visible = length>0;
    bar.scale.x = length;
    bar.position.x = edge+length/2+(i ? .07 : -.07);
    edge += length;
  });
  camera.left = -1.6*canvas.clientWidth/canvas.clientHeight;
  camera.right = -camera.left;
  camera.updateProjectionMatrix();
  renderer.setSize(canvas.clientWidth,canvas.clientHeight,false);
  renderer.render(scene,camera);
}
fields.forEach(field => field.addEventListener('input',draw));
new ResizeObserver(draw).observe(canvas);
