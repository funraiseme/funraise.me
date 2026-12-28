'use client'

// ClientRequest serializes every body as JSON. Image uploads stream the original bytes.
export function uploadPostImage(postId: string, file: File, progress: (percent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const upload = new XMLHttpRequest()
    upload.open('POST', `/api/v1/posts/${encodeURIComponent(postId)}/image`)
    upload.timeout = 60000
    upload.upload.addEventListener('progress', event => {
      if (event.lengthComputable) progress(Math.round((100 * event.loaded) / event.total))
    })
    upload.addEventListener('load', () => {
      if (upload.status === 201) resolve()
      else reject(new Error('Image rejected'))
    })
    upload.addEventListener('error', () => reject(new Error('Image upload failed')))
    upload.addEventListener('timeout', () => reject(new Error('Image upload timed out')))
    upload.send(file)
  })
}
