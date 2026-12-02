// April's approved layout, captured from the local calendar editor.
// Positions are editor offsets in a 430-point portrait viewport; angles are degrees.
export const aprilPose={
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

// Phone composition approved in the iPhone layout editor. Offsets use viewport fractions.
export const phonePose={
  year:{x:0.037400272,y:0.001804308,scale:1.71,angle:0},
  month:{x:-0.026497255,y:0.085212098,scale:1.3,angle:0},
  recent:{x:0.626828956,y:0.032300128,scale:1,angle:0},
  materials:{x:0.003875969,y:0.075788374,scale:1,angle:0},
  footer:{x:-0.02248062,y:0.228871061,scale:1,angle:0},
  grid:{x:-0.001550388,y:0.091674241,scale:1,angle:0},
  "quick-2":{x:0.02777588,y:-0.002918835,scale:1,angle:0}
};

// Reference date-ink clearance used by the seasonal camera.
export const weekdayDateGap=(width,mobile)=>mobile?75*width/430:93*width/1070;

// Header optical measurements: fractional outer margin and top offset from the controls, in year ems.
export const headerPins={"year":{"margin":0.05394824,"top":-0.404852},"month":{"margin":0.06381276,"top":1.89129057},"recent":{"margin":0.03922999,"top":1.85139974}};
export const aprilQuickWidth=93;
