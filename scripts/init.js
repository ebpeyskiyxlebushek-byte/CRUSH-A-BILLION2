import {init,close} from '../lib/store.js';
try{await init();console.log('PostgreSQL ready');}finally{await close();}
