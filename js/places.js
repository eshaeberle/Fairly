/* Coordinates from the map handoff use GeoJSON order: longitude, latitude. */
// The keys are shared by trip URLs, the route snapshots, and the pricing workbook import.
// The short labels fit on map pins. The innerM30 flag records which stops are inside the M-30.
window.FairlyPlaces = {
  tower: {name: 'IE Tower', short: 'IE Tower', coords: [-3.6877, 40.4779]},
  molina: {name: 'IE María de Molina', short: 'María de Molina', coords: [-3.6827, 40.43775], innerM30: true},
  alcala: {name: 'Puerta de Alcalá', short: 'Puerta de Alcalá', coords: [-3.68873, 40.41999], innerM30: true},
  moncloa: {name: 'Intercambiador de Moncloa', short: 'Moncloa', coords: [-3.71946, 40.43522], innerM30: true},
  airport: {name: 'Madrid-Barajas Airport T4', short: 'Barajas T4', coords: [-3.593, 40.4917]}
};
