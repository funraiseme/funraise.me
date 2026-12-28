export function Landscape({ coast }: { coast: boolean }) {
  return (
    <svg
      viewBox='0 0 480 180'
      aria-hidden='true'
      className='scene'
    >
      <rect
        width='480'
        height='180'
        fill={coast ? '#b8dce8' : '#f4c78f'}
      />
      <circle
        cx={coast ? 135 : 322}
        cy='77'
        r='51'
        fill={coast ? '#fff7bc' : '#fb6546'}
      />
      {coast ? (
        <>
          <path
            fill='#276879'
            d='M0 120 Q60 110 170 115 T480 98 V180 H0Z'
          />
          <path
            fill='#fff9eb'
            d='M218 95h139l-23 24h-98z M250 91V69h82v22z M270 65V48h43v17z'
          />
          <path
            fill='#d95937'
            d='M280 45V29h16v16z M224 102h126l-6 7H230z'
          />
          <path
            stroke='#276879'
            strokeDasharray='10 5'
            strokeWidth='7'
            d='M257 80h70'
          />
          <path
            fill='#60b7bd'
            d='M0 142 Q40 123 100 138 T235 142 T400 137 L480 150V180H0Z'
          />
          <path
            fill='none'
            stroke='#143c40'
            strokeWidth='3'
            d='M44 49q12 0 16 7q5-7 16-7 M79 30q9 0 14 6q4-6 12-6'
          />
        </>
      ) : (
        <>
          <path
            fill='#c46a46'
            d='M0 149 159 33 247 99 290 69 480 175V180H0Z'
          />
          <path
            fill='#fff8e1'
            d='M102 75 159 33 214 74 165 60 157 74 146 62Z'
          />
          <path
            fill='#447262'
            d='M0 86Q74 68 237 128L480 75V180H0Z'
          />
          <path
            fill='#183e36'
            d='M0 130Q140 113 276 144L480 103V180H0Z'
          />
          {[29, 85, 360, 415, 452].map((x, index) => (
            <path
              key={x}
              transform={`translate(${x} ${index % 2 === 0 ? 82 : 54})`}
              fill='#183e36'
              d='M0 0 -31 81H31Z'
            />
          ))}
        </>
      )}
    </svg>
  )
}
