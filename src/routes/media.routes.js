import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { rateLimit } from 'express-rate-limit';
import { pool } from '../db/pool.js';
import { config } from '../config/index.js';
import { requireStaff,requireCsrf } from '../middleware/auth.js';
import { writeAudit } from '../models/audit.js';
export const mediaAdminRouter=Router(),mediaPublicRouter=Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:0,parts:1}});
const videoUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:50*1024*1024,files:1,fields:0,parts:1}});
const imageRateLimit=rateLimit({windowMs:15*60*1000,limit:60,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Upload limit reached. Please try again in 15 minutes.'}});
const videoRateLimit=rateLimit({windowMs:15*60*1000,limit:10,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Video upload limit reached. Please try again in 15 minutes.'}});

async function saveMedia(req,{contentType,bytes,width=null,height=null}) {
  const id=randomUUID(),url=new URL('/api/v1/media/'+id,config.apiUrl).href,client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('INSERT INTO media(id,content_type,bytes,width,height,uploaded_by) VALUES($1,$2,$3,$4,$5,$6)',[id,contentType,bytes,width,height,req.staff.id]);
    const details=width===null?{bytes:bytes.length,media_type:'video'}:{bytes:bytes.length,width,height};
    await writeAudit({actor:req.staff,action:'media.uploaded',targetType:'media',targetId:id,details},client);
    await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  return {id,url,width,height};
}

mediaAdminRouter.post('/',requireStaff,requireCsrf,imageRateLimit,upload.single('image'),async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose an image to upload.'});
  let processed;
  try{
    const image=sharp(req.file.buffer,{limitInputPixels:20000000,failOn:'warning'});
    const metadata=await image.metadata();
    if(!['jpeg','png','webp','avif','heif'].includes(metadata.format)||metadata.pages>1)throw new Error('Unsupported image');
    processed=await image.rotate().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer({resolveWithObject:true});
  }catch(_){return res.status(400).json({error:'Upload a valid, non-animated JPEG, PNG, WebP or AVIF image, up to 5 MB and 20 megapixels.'});}
  const result=await saveMedia(req,{contentType:'image/webp',bytes:processed.data,width:processed.info.width,height:processed.info.height});
  res.status(201).json(result);
});

function videoContentType(bytes) {
  if(bytes.length>=12&&bytes.toString('ascii',4,8)==='ftyp')return 'video/mp4';
  if(bytes.length>=4&&bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3)return 'video/webm';
  return null;
}

mediaAdminRouter.post('/videos',requireStaff,requireCsrf,videoRateLimit,videoUpload.single('video'),async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose an MP4 or WebM video to upload.'});
  const contentType=videoContentType(req.file.buffer);
  if(!contentType)return res.status(400).json({error:'Upload a valid MP4 or WebM video, up to 50 MB.'});
  const result=await saveMedia(req,{contentType,bytes:req.file.buffer});
  res.status(201).json({...result,content_type:contentType});
});

function parseByteRange(header,size) {
  if(!header)return null;
  const match=/^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if(!match)return false;
  let start,end;
  if(!match[1]){
    const suffix=Number(match[2]);
    if(!Number.isSafeInteger(suffix)||suffix<=0)return false;
    start=Math.max(size-suffix,0);end=size-1;
  }else{
    start=Number(match[1]);end=match[2]?Number(match[2]):size-1;
  }
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return false;
  return {start,end:Math.min(end,size-1)};
}

mediaPublicRouter.get('/:id',async(req,res)=>{
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(req.params.id))return res.status(404).end();
  const url=new URL('/api/v1/media/'+req.params.id,config.apiUrl).href;
  const published=(await pool.query("SELECT EXISTS(SELECT 1 FROM properties WHERE publication_status='published' AND data->'images' ? $1) OR EXISTS(SELECT 1 FROM properties WHERE publication_status='published' AND data->'videos' ? $1) OR EXISTS(SELECT 1 FROM gallery WHERE publication_status='published' AND data->>'image_url'=$1) AS visible",[url])).rows[0].visible;
  let staff=false;
  if(!published&&req.session.staffId)staff=(await pool.query('SELECT 1 FROM staff WHERE id=$1 AND is_active',[req.session.staffId])).rowCount>0;
  if(!published&&!staff)return res.status(404).end();
  const item=(await pool.query('SELECT content_type,octet_length(bytes) AS size FROM media WHERE id=$1',[req.params.id])).rows[0];
  if(!item)return res.status(404).end();
  const isVideo=item.content_type.startsWith('video/');
  const range=isVideo?parseByteRange(req.get('Range'),item.size):null;
  if(range===false)return res.status(416).set('Content-Range',`bytes */${item.size}`).end();
  const {rows}=range
    ?await pool.query('SELECT substring(bytes FROM $2 FOR $3) AS bytes FROM media WHERE id=$1',[req.params.id,range.start+1,range.end-range.start+1])
    :await pool.query('SELECT bytes FROM media WHERE id=$1',[req.params.id]);
  const bytes=rows[0]?.bytes;
  if(!bytes)return res.status(404).end();
  // Recheck publication on every read so unpublishing also removes public access.
  const headers={'Content-Type':item.content_type,'Cross-Origin-Resource-Policy':'cross-origin','Cache-Control':'no-store','Content-Disposition':'inline','Content-Length':String(bytes.length)};
  if(isVideo)headers['Accept-Ranges']='bytes';
  if(range)headers['Content-Range']=`bytes ${range.start}-${range.end}/${item.size}`;
  res.status(range?206:200).set(headers).send(bytes);
});
