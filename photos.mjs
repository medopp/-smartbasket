import {Buffer} from 'node:buffer';

// Every shipment (normal or unknown-owner) keeps up to 5 photos.
export const MAX_PHOTOS=5;

// Ordered photo list of a row: [{key,bytes}]. Rows saved before the photos column fall back to the old columns.
export function photoList(row){
 if(Array.isArray(row?.photos)&&row.photos.length)return row.photos.filter(p=>p&&typeof p.k==='string').map(p=>({key:p.k,bytes:Number(p.b)||0}));
 return [row?.photo_key&&{key:row.photo_key,bytes:Number(row.photo_bytes)||0},row?.photo2_key&&{key:row.photo2_key,bytes:Number(row.photo2_bytes)||0}].filter(Boolean);
}

// Columns to save for a list. The old columns mirror the first photos so older readers keep working.
export function photoColumns(list,{second=false}={}){
 const cols={photos:list.map(p=>({k:p.key,b:p.bytes})),photo_key:list[0]?.key??null,photo_bytes:list[0]?.bytes??0};
 if(second)Object.assign(cols,{photo2_key:list[1]?.key??null,photo2_bytes:list[1]?.bytes??0});
 return cols;
}

// Slot from the path: /photo → 1, /photo2 → 2, /photo/3 → 3.
export function photoSlot(part){
 if(!part||part==='/photo')return 1;
 if(part==='/photo2')return 2;
 const n=Number(part.slice('/photo/'.length));
 return Number.isInteger(n)&&n>=1&&n<=MAX_PHOTOS?n:0;
}

// Replace slot n, or add it as the next one. Returns null when the slot is out of range.
export function withPhoto(list,slot,photo){
 if(slot<1||slot>MAX_PHOTOS||slot>list.length+1)return null;
 const next=list.slice();next[slot-1]=photo;return next;
}

// Decoded and checked image from a data: URL, or an Arabic error message.
export function decodePhoto(value){
 const m=typeof value==='string'&&value.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
 if(!m)return {error:'اختر صورة JPG أو PNG أو WebP.'};
 const bytes=Buffer.from(m[2],'base64');
 if(bytes.length<12||bytes.length>5242880)return {error:'الصورة غير صالحة أو أكبر من 5 ميجابايت.'};
 const valid=m[1]==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):m[1]==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
 if(!valid)return {error:'محتوى الصورة لا يطابق نوعها.'};
 return {type:m[1],bytes};
}
