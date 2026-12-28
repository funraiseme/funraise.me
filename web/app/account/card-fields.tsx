export function CardFields({ es, hidden }: { es: boolean; hidden: boolean }) {
  return (
    <div hidden={hidden}>
      <label htmlFor='number'>{es ? 'Número de tarjeta' : 'Card number'}</label>
      <div
        className='card-field'
        id='number'
      />
      <label htmlFor='expiration'>{es ? 'Vencimiento' : 'Expiry'}</label>
      <div
        className='card-field'
        id='expiration'
      />
      <label htmlFor='cvv'>CVV</label>
      <div
        className='card-field'
        id='cvv'
      />
    </div>
  )
}
