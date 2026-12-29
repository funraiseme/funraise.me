import { ImageResponse } from 'next/og'

const size = { width: 1200, height: 630 }

export default function Cover() {
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#173d35',
        background: '#fcfaf2',
        fontSize: 138,
        fontWeight: 700,
        letterSpacing: '-6px',
      }}
    >
      <div
        style={{
          display: 'flex',
          width: 105,
          height: 105,
          background: '#dc512d',
          borderRadius: 55,
          marginRight: 28,
        }}
      />
      funraise.me
    </div>,
    size,
  )
}
