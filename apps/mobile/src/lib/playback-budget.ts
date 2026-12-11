import {useEffect,useState} from 'react';
import {Platform} from 'react-native';
import {requireOptionalNativeModule} from 'expo-modules-core';
const native=Platform.OS==='ios'?requireOptionalNativeModule('FloatingPlayback'):null;
export function useConstrainedPlayback(active: boolean) {
  const [constrained,setConstrained]=useState(false);
  useEffect(()=>{
    if(!active || !native?.diagnostics) return;
    const check=()=>{try{const state=native.diagnostics().thermalState;setConstrained(typeof state==='number'&&state>=2);}catch{}};
    check();const timer=setInterval(check,10000);return()=>clearInterval(timer);
  },[active]);
  return constrained;
}
