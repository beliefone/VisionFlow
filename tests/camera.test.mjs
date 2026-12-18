import test from 'node:test';
import assert from 'node:assert/strict';
import {openCamera,cameraHelp} from '../extension/camera.mjs';

function cameras(failures={}){
  const calls=[];
  const media={
    async enumerateDevices(){
      return [
        {kind:'audioinput',label:'MacBook Mic',deviceId:'audio'},
        {kind:'videoinput',label:'USB Camera',deviceId:'usb'},
        {kind:'videoinput',label:'MacBook Air相机',deviceId:'mac'}
      ];
    },
    async getUserMedia({video,audio}){
      assert.equal(audio,false);
      const id=video.deviceId?.exact||'default';
      calls.push(id);
      if(failures[id])throw new DOMException('test',failures[id]);
      return id;
    }
  };
  return {media,calls};
}
test('扩展屏默认相机排在前面时优先使用内置摄像头',async()=>{
  const {media,calls}=cameras();
  assert.equal(await openCamera('',media),'mac');
  assert.deepEqual(calls,['mac']);
});
test('自动模式会在相机不可用时尝试其他视频输入',async()=>{
  const {media,calls}=cameras({mac:'NotReadableError'});
  assert.equal(await openCamera('',media),'usb');
  assert.deepEqual(calls,['mac','usb']);
});
test('手动指定相机时不会打开其他设备',async()=>{
  const {media,calls}=cameras({usb:'OverconstrainedError'});
  await assert.rejects(openCamera('usb',media),{name:'OverconstrainedError'});
  assert.deepEqual(calls,['usb','usb']);
  assert.match(cameraHelp('OverconstrainedError'),/MacBook/);
});
test('用户拒绝权限后不再尝试其他相机',async()=>{
  const {media,calls}=cameras({mac:'NotAllowedError'});
  await assert.rejects(openCamera('',media),{name:'NotAllowedError'});
  assert.deepEqual(calls,['mac']);
});
test('未授权时无设备名称，仍能向浏览器请求默认摄像头',async()=>{
  const {media,calls}=cameras();
  media.enumerateDevices=async()=>[{kind:'videoinput',deviceId:'',label:''}];
  assert.equal(await openCamera('',media),'default');
  assert.deepEqual(calls,['default']);
});
