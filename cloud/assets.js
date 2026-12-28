import { randomUUID } from 'node:crypto'
import * as blob from '@vercel/blob'

const prefix = 'fieldwork/design/v1/'
const chunkSize = 2_000_000
const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
function requireInput(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), {status})
}

// Only accept raster headers with bounded dimensions. Clients decode the image
// before submitting it and again before adding downloaded bytes to a library.
function imageHeader(data) {
  const fits = (w,h) => w > 0 && h > 0 && w * h <= 16_000_000
  if (data.length >= 33 && data.subarray(0,16).toString('hex') === '89504e470d0a1a0a0000000d49484452')
    return fits(data.readUInt32BE(16), data.readUInt32BE(20))
  if (data[0] !== 255 || data[1] !== 216) return false
  let i = 2
  while (i + 4 <= data.length && data[i++] === 255) {
    while (data[i] === 255) i++
    const marker = data[i++]
    if (i + 2 > data.length || marker === 218 || marker === 217) break
    const length = data.readUInt16BE(i)
    if (length < 2 || i + length > data.length) break
    if ([192,193,194].includes(marker) && length >= 8)
      return fits(data.readUInt16BE(i + 3), data.readUInt16BE(i + 5))
    i += length
  }
  return false
}

// The caller has verified membership and holds the workspace lock until commit.
// The optional store is only used by isolated tests. No path comes from the client.
export async function assets(db, body, user, space, store = blob) {
  const {op,asset,index,total,data} = body
  requireInput(uuid(asset) && Number.isInteger(index) && index >= 0 && index < 4, 'Invalid asset or part.')
  const {rows:[row]} = await db.query(
    'SELECT *, expires_at IS NULL AS linked FROM design_assets WHERE workspace=$1 AND id=$2 FOR UPDATE',
    [space.id, asset])
  if (op === 'download') {
    requireInput(row?.linked && index < row.parts.length, 'Image unavailable.', 404)
    const result = await store.get(row.parts[index], {access:'private'})
    requireInput(result?.statusCode === 200, 'Image storage unavailable.', 503)
    const bytes = Buffer.from(await new Response(result.stream).arrayBuffer())
    return {data:bytes.toString('base64'), total:row.total}
  }
  requireInput(op === 'upload' && Number.isInteger(total) && index < total && total <= 4,
    'Invalid upload sequence.')
  requireInput(typeof data === 'string' && data.length <= Math.ceil(chunkSize / 3) * 4,
    'Invalid image part.', 413)
  const bytes = Buffer.from(data,'base64')
  requireInput(bytes.length > 0 && bytes.length <= chunkSize && bytes.toString('base64') === data &&
    (index === total - 1 || bytes.length === chunkSize), 'Invalid image part.')
  if (index === 0) {
    requireInput(!row, 'Start a new upload.', 409)
    requireInput(imageHeader(bytes), 'Choose a PNG or JPEG up to 16 megapixels.')
  } else {
    requireInput(row && !row.linked && row.uploader === user.id &&
      row.parts.length === index && row.total === total && row.expires_at > new Date(),
      'Upload expired or out of sequence.', 409)
  }
  const {rows:[quota]} = await db.query(
    'SELECT count(*)::int AS files, COALESCE(sum(bytes),0)::int AS used FROM design_assets WHERE workspace=$1',
    [space.id])
  requireInput((index > 0 || quota.files < 256) && quota.used + bytes.length <= 64_000_000,
    'Workspace storage is full (64 MB or 256 images including pending removals).', 413)

  if (index === 0) {
    const inserted = await db.query(
      'INSERT INTO design_assets(id,workspace,uploader,total) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',
      [asset, space.id, user.id, total])
    requireInput(inserted.rows.length, 'Start a new upload.', 409)
  }
  const path = prefix + space.id + '/' + asset + '/' + index + '-' + randomUUID()
  await store.put(path, bytes, {
    access:'private', addRandomSuffix:false, allowOverwrite:false, contentType:'application/octet-stream'
  })
  await db.query(
    'UPDATE design_assets SET parts=array_append(parts,$3), bytes=bytes+$4 WHERE workspace=$1 AND id=$2',
    [space.id, asset, path, bytes.length])
  return {ok:true}
}

export async function reconcile(db, space, snapshot) {
  requireInput(snapshot?.version === 1 && Array.isArray(snapshot.briefs) && snapshot.briefs.length,
    'Expected a design library.')
  const ids = []
  for (const brief of snapshot.briefs) {
    requireInput(Array.isArray(brief?.items), 'Expected a brief with images.')
    for (const item of brief.items) {
      requireInput(uuid(item?.asset), 'Invalid image reference.')
      ids.push(item.asset)
    }
  }
  requireInput(ids.length <= 256 && new Set(ids).size === ids.length, 'Invalid image list.')
  const refs = await db.query(
    'SELECT id FROM design_assets WHERE workspace=$1 AND id=ANY($2::uuid[]) ' +
    'AND cardinality(parts)=total AND (expires_at IS NULL OR expires_at>now()) FOR UPDATE',
    [space.id, ids])
  requireInput(refs.rows.length === ids.length, 'An image is missing or incomplete.', 409)
  // Only retire previously linked assets. Other members may be uploading.
  await db.query(
    'UPDATE design_assets SET expires_at=NULL WHERE workspace=$1 AND id=ANY($2::uuid[]) AND expires_at IS NOT NULL',
    [space.id, ids])
  await db.query(
    'UPDATE design_assets SET expires_at=now() WHERE workspace=$1 AND NOT (id=ANY($2::uuid[])) AND expires_at IS NULL',
    [space.id, ids])
}

export async function clean(db, store = blob) {
  // Remove references first. Concurrent writes must recheck the expiration under
  // the row lock. A failed deletion can be retried by the orphan sweep below.
  const {rows} = await db.query(
    'DELETE FROM design_assets WHERE workspace IS NULL OR expires_at<=now() RETURNING parts')
  const stale = rows.flatMap(r=>r.parts)
  for (let i=0; i<stale.length; i+=100) await store.del(stale.slice(i,i+100))

  // A PUT may have succeeded before the corresponding SQL transaction rolled back.
  // Use a grace period so an in-flight request cannot lose a newly written part.
  const cutoff = Date.now() - 86_400_000
  let cursor
  do {
    const page = await store.list({prefix, cursor, limit:500})
    const old = page.blobs.filter(b=>b.uploadedAt.getTime() < cutoff).map(b=>b.pathname)
    if (old.length) {
      const linked = await db.query(
        'SELECT unnest(parts) AS path FROM design_assets WHERE parts && $1::text[]', [old])
      const known = new Set(linked.rows.map(r=>r.path))
      const orphaned = old.filter(path=>!known.has(path))
      for (let i=0; i<orphaned.length; i+=100) await store.del(orphaned.slice(i,i+100))
    }
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)
}
