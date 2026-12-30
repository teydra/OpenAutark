// Pairing devices to a company (identity-sync §3.4, P5 30.11.2026): one field "Enter a code" – the Company ID (one per
// company: the new device joins as a device of a new or existing person) or a person's My ID (their Personal ID: the new
// device joins as one of that person's devices), typed or scanned from the QR (shared/company/codes.ts). The new device
// finds a device of the company (this network first, then the meeting server); every device that may accept shows the
// request (a Company ID: every device of the company; a My ID: that person's devices and every CEO's); the first answer
// wins. The new device shows a code, and Accept takes it typed: it alone tells the two devices that they talk to each other,
// so no list and no notice carries it. Accept names the device and – for a Company ID – the person and where they stand in
// the org; the accepting device makes the numbers, signs the certificate and hands over the company key and the devices
// list, sealed. The ninth digit is Luhn for legacy codes, Luhn + 2 for reserved companies (shared/company/codes.ts).
// The QR's link names the company's key too, so only that company's devices are asked, and the new device shows four
// digits; after typed digits it shows eight: the last four are its own, and the other device's answer proves that they were
// typed there. With a PC of an older version that takes no code the new device asks for that PC's code (`check`).
// Owns: the shapes shared by runtime and UI for this flow, the check digit, the remote.* methods and the remote.updated
// event (augmenting Methods / EventMap). Never: carries keys, session secrets, grants or tokens.

                                                      
                                              

/** Luhn check digit for a string of digits. */
export function luhnDigit(payload        )         {
  let sum = 0;
  for (let index = 0; index < payload.length; index++) {
    let digit = Number(payload[payload.length - 1 - index]);
    if (index % 2 === 0) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit;
  }
  return String((10 - (sum % 10)) % 10);
}

/** True for 9 digits whose last one is the Luhn check digit of the first eight. */
export function validRemoteId(digits        )          {
  return /^\d{9}$/.test(digits) && luhnDigit(digits.slice(0, 8)) === digits[8];
}

/** The digits of a code as somebody typed or pasted it ("4536 8127"). */
export const codeDigits = (text        )         => text.replace(/\D/g, '');
/** A code as a screen shows it: eight digits in two groups. */
export const codeText = (digits        )         => (digits.length === 8 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits);
/** Under a request that waits on an older device: it takes no typed code from another one. */
export const olderHolderText = (holder        )         => `Accept it on ${holder}, or update ${holder}.`;

/** What the code typed means: 'company' – the Company ID (a device of a new or existing person); 'personal' – a person's My ID. */
                                              
/** What kind of device joins. */
                                                

/** This device as the Devices page shows it. */
                             
                   
               
                      
                                                                                            
                    
                                                                                                                             
                     
                                                                                                         
                
                                              
                
                  
                                                                                                     
             
 

/** A device asking to join, waiting for a person's answer. */
                                 
                                                                                                                         
                    
             
                 
                         
                   
               
                      
                                                                                                                                    
               
                                                                            
             
                                                               
                
                                                                                             
                   
                    
                                                                                                              
                                           
                                                                                                
                        
                                                                                                                       
                                     
                                                                                                                                           
              
     
                                                                                                                             
                                                                                          
     
                                                                                         
 

/** The person Accept makes for a Company ID join (people.save) – made when that device collects the answer. */
                            
               
                 
                                                                                               
                     
                                                                                          
                    
 

/** This device's own request to join (one at a time). */
                                 
             
                                   
                
                                                                    
                  
                                                                 
                   
                                                              
                  
                                                                                                              
                  
                                                                                                                                          
                    
                                                                                                                      
                   
                   
                                                                                                                                    
                
                      
                                                                                                                      
               
                                                                                                             
               
                                                                                                                                                      
                           
                                                                                                                                                                  
                                                                                               
                  
                    
 

/** What the Devices page shows (remote.state; `remote.updated` carries changes). */
                              
                   
                             
                            
                                                                                          
                  
                                                                                                                                                  
                 
                                                                                                                                     
                
                                                                                                                                               
                                                                                                                                             
                                                                                                              
 

/** A code with its QR, as the profile menu (My ID) and Team (Company ID) show it. */
                                                                        

/** A join code's role (2.1.87): worker – a member person of its own (a CEO's device makes it); own – one more device of the maker's person. */
                                          
                                                                   
/** A join code made here, as lists show it – never the code. `wrongTries`: proofs that did not match it. */
                                                                                                                                                                                                

/** How a cloud PC installs the runtime and joins with a join code (scripts/install-runtime.sh): devices.invite and Settings › Devices › Join code. */
export const INSTALL_URL = 'https://github.com/teydra/OpenAutark/releases/latest/download/install-runtime.sh';
export const joinCommand = (code        ) => `curl -fsSL ${INSTALL_URL} -o install-runtime.sh && AUTARK_JOIN=${code} AUTARK_START=1 sh install-runtime.sh`;

/** A company the person has on another device of theirs ("Add to this device", runtime/remote/company-offers.ts): `key` its public key, `on` the device that has it. */
                        
                                                                                       
                 
              
               
                
             
                                                                  
             
                                                                                                      
             
                
                                                                             
                                                                                                                                  
                                                            
                  
 
/** The details of remote.find's conflict: the folder on this PC that holds the company already (null: the first one). Left out for a caller it is not meant for (rpc/handlers/remote.ts folderFor). */
                                                    
/** What a tap on an offer brings a phone. */
                                                                                                                    

                                    
                     
                                                                                                                       
                                                          
                                                                                                                                                                 
                                                                      
                                                                                                                                   
                                                                                          
                                                                                        
                                                               
                                                                                                                                                        
                                                                             
                                                                                                                         
                                                                          
                                                                                 
                                                            
                                                                                                                                                                                                          
                                                                                                               
                                                                                                                        
                                                                                                                        
                                                                                               
                                                                                                                                            
                                                                                                                 
                                                                                                                   
                                                                                                                                     
                                                                                                                                                                                                       
                                                                                                                                                                                             
                                                                                                                                                                              
                                                                                                  
                                                                                                                                                                                    
                                                                                                                                                    
                                                                                              
                                                                                                                                   
                                                                                                                                                                  
                                                                                                                                          
                                                                                              
                                                                                          
                                                                                          
                                                                                                                                                                   
                                                                                                                                                          
                                                                                                   
                                                                                 
                                                                                                                          
                                                                                               
                                                                                                                            
                                                                                                                    
                                                                                            
                                                             
                                                                             
                                                                                   
   
 

                                   
                      
                                                                                                                     
                                  
   
 
