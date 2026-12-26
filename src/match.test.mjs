import test from "node:test"; import assert from "node:assert";
import {scoreSong as s, scoreAlbum as al, queryFor, norm} from "./match.js";
const c=(title,artists,album="",rank=0)=>({title,artists:[].concat(artists),album,rank});
test("songs",()=>{
 assert.ok(s({title:"野狼disco",artist:"宝石Gem",album:"野狼disco"},c("野狼Disco",["宝石Gem"],"野狼Disco"))>90);
 assert.equal(s({title:"野狼disco",artist:"宝石Gem"},c("别的歌",["宝石Gem"])),0);
 assert.ok(al({title:"JTW西遊記",artist:"Khalil Fong"},c("Ring Finger",["方大同"],"JTW西游记"))>0);
 assert.equal(norm("愛情轉移"),"爱情转移");
 assert.deepEqual(queryFor({kind:"song",title:"野狼Disco (feat. 陈伟霆)",artist:"宝石Gem"}),["野狼disco 宝石gem","野狼disco"]);
});
