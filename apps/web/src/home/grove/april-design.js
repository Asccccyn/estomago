// April's approved layout, captured from the local calendar editor.
// Positions are editor offsets in a 430-point portrait viewport; angles are degrees.
export const aprilPose={
  "week-0": {
    "x": -0.06882516781013169,
    "y": 0.11516188318518604,
    "scale": 1,
    "angle": -7
  },
  "week-1": {
    "x": -0.07184069361277444,
    "y": 0.10655046062441485,
    "scale": 1,
    "angle": -6
  },
  "week-2": {
    "x": -0.07095964321357286,
    "y": 0.10019881405106747,
    "scale": 1,
    "angle": -4
  },
  "week-3": {
    "x": -0.08434693113772455,
    "y": 0.007686706044178329,
    "scale": 1,
    "angle": -5
  },
  "week-4": {
    "x": -0.07879553393213572,
    "y": -0.0024100424213702003,
    "scale": 1,
    "angle": -7
  },
  "week-6": {
    "x": -0.05527226796407187,
    "y": -0.020054789453608134,
    "scale": 1,
    "angle": -6
  },
  "week-5": {
    "x": -0.06283526696606787,
    "y": -0.011027244460370117,
    "scale": 1,
    "angle": -6
  },
  "quick-1": {
    "x": 0.013933071357285429,
    "y": -0.0002196201726908098,
    "scale": 1,
    "angle": 0
  },
  "quick-2": {
    "x": 0.02700068612774451,
    "y": 0.0002196201726908085,
    "scale": 1,
    "angle": 0
  },
  "recent": {
    "x": 0.6844981911177644,
    "y": -0.017979956769502845,
    "scale": 1,
    "angle": 0
  },
  "year": {
    "x": 0.030423527944111697,
    "y": -0.03405268572353288,
    "scale": 1.65,
    "angle": 0
  },
  "month": {
    "x": -0.07590288173652696,
    "y": 0.08275056927860552,
    "scale": 1.45,
    "angle": 0
  }
};

// The hand-set April distances, regularised to whole CSS pixels on the
// 430-point phone and 1070-point desktop field. Row count does not alter this gap.
export const weekdayDateGap=(width,mobile)=>mobile?75*width/430:93*width/1070;
export const aprilIncline=-6.04461;
// Header optical measurements: fractional outer margin and top offset from the controls, in year ems.
export const headerPins={"year":{"margin":0.05394824,"top":-0.404852},"month":{"margin":0.06381276,"top":1.89129057},"recent":{"margin":0.03922999,"top":1.85139974}};
export const aprilQuickWidth=93;
